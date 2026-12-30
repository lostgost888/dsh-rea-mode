"""Build a reviewable candidate or verify an existing release. Never publish here."""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path
from urllib.request import urlopen

SLUG = 'dsh-rea-mode'
REPO = 'lostgost888/' + SLUG
NAME = '@lostgost/' + SLUG
REGISTRY = 'https://registry.npmjs.org/'
ROOT = Path.cwd()
REQUIRED = {'package.json', 'LICENSE', 'README.md', 'CHANGELOG.md', 'docs/README.en.md',
            'docs/CHANGELOG.en.md', 'docs/DETAIL.md', 'docs/DETAIL.en.md', 'icon.svg',
            'locale/en.json', 'locale/zh.json', 'cordis.patch.yml'}


def check(ok, reason):
    if not ok:
        raise SystemExit(reason)


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def npm(*args):
    command = 'npm.cmd' if os.name == 'nt' else 'npm'
    env = {k: v for k, v in os.environ.items() if k.upper() not in
           {'NPM_TOKEN', 'NODE_AUTH_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'}}
    env.update(NPM_CONFIG_OFFLINE='true', NPM_CONFIG_IGNORE_SCRIPTS='true')
    if args[0] == 'publish':
        check('--dry-run' in args, 'Live publishing is disabled')
        env['NPM_CONFIG_DRY_RUN'] = 'true'
    return json.loads(subprocess.check_output(
        [command, *args, '--offline', '--ignore-scripts', '--json', '--loglevel=error',
         '--registry=' + REGISTRY], env=env, text=True, encoding='utf-8'))


def manifest():
    data = json.loads(Path('package.json').read_text('utf-8'))
    check(data['name'] == NAME and not data.get('private'), 'Wrong package identity or private flag')
    check(data['repository']['url'] == f'git+https://github.com/{REPO}.git', 'Unexpected repository')
    config = data['publishConfig']
    check(config['registry'] == REGISTRY and config['access'] == 'public' and
          config.get('tag', 'latest') == 'latest', 'Unexpected npm destination')
    check(data['license'] == 'MIT' and data['dsh']['bundle']['patch'] == './cordis.patch.yml',
          'Check package license and DSH entry')
    check(not set(data.get('scripts', {})).intersection({'preinstall', 'install', 'postinstall'}),
          'Unexpected install hook')
    check(not Path('.npmrc').exists(), 'Project-level npm config is not allowed in this checkout')
    return data


def check_ref(version):
    tag = os.environ.get('EXPECTED_TAG', '')
    check(re.fullmatch(r'v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)', tag)
          and tag == 'v' + version, 'Expected a stable tag matching the package version')
    check(os.environ['GITHUB_REPOSITORY'] == REPO, 'Wrong workflow repository')
    event = os.environ['GITHUB_EVENT_NAME']
    if event == 'release':
        payload = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text('utf-8'))
        release = payload['release']
        check(payload['action'] == 'published' and not release['draft'] and not release['prerelease']
              and release['tag_name'] == tag and os.environ['GITHUB_REF'] == 'refs/tags/' + tag,
              'Only published stable releases are eligible')
        check(git('rev-parse', 'refs/tags/' + tag + '^{commit}') == git('rev-parse', 'HEAD'),
              'Release tag moved')
    else:
        check(event == 'workflow_dispatch' and os.environ['GITHUB_REF'] == 'refs/heads/main',
              'Manual rehearsal must use main')
    check(git('rev-parse', 'HEAD') == os.environ['GITHUB_SHA'], 'Incorrect checkout')
    subprocess.run(['git', 'merge-base', '--is-ancestor', 'HEAD', 'refs/remotes/origin/main'], check=True)


def preview(data):
    allowed = {'package.json', 'README.md', 'LICENSE'}
    for pattern in data['files']:
        check(re.fullmatch(r'[a-zA-Z0-9_./*\-]+', pattern) and not pattern.startswith(('/', '.'))
              and '..' not in pattern and '**' not in pattern, 'Unsafe files rule')
        allowed.update(x.relative_to(ROOT).as_posix() for x in ROOT.glob(pattern) if x.is_file())
    names = [row['path'] for row in npm('pack', '--dry-run')[0]['files']]
    check(set(names) == allowed and len({n.casefold() for n in names}) == len(names),
          'npm preview differs from the package allowlist')
    check(REQUIRED <= allowed, 'Missing bilingual documentation or required assets')
    if SLUG == 'dsh-media-cards':
        check('THIRD-PARTY-NOTICES.txt' in allowed, 'Missing bundled dependency notice')
    for name in names:
        path = ROOT / name
        check(path.resolve(strict=True) == path and re.fullmatch(r'[a-zA-Z0-9_./\-]+', name)
              and not any(part.startswith('.') or part.lower() in {'test', 'tests', 'node_modules', 'scripts'}
                          for part in Path(name).parts), 'Unsafe path in package')
        check(not name.lower().endswith(('.tgz', '.zip', '.log', '.pem', '.key', '.bak', '.sqlite')),
              'Unwanted archive, secret or local file')
        content = path.read_bytes()
        check(not re.search(rb'-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:npm_|gh[pousr]_)[A-Za-z0-9]{36,}',
                            content), 'Possible credential in package: ' + name)
        check(content == subprocess.check_output(['git', 'show', 'HEAD:' + name]),
              'Untracked or modified release member: ' + name)
    print(f'{NAME}: checked {len(names)} package files against Git')
    return allowed


def fetch(url):
    with urlopen(url, timeout=30) as response:
        check(response.status == 200 and response.url.startswith('https://'), 'Unexpected download')
        data = response.read(16 * 1024 * 1024 + 1)
    check(len(data) <= 16 * 1024 * 1024, 'Unexpected download size')
    return data


def rehearse(version, allowed):
    expected = json.loads((ROOT / '.github/release.json').read_text('utf-8'))
    check(expected['version'] == version, 'Release approval does not match the manifest')
    directory = Path(os.environ['RUNNER_TEMP']) / 'verified-package'
    directory.mkdir()
    filename = f'lostgost-{SLUG}-{version}.tgz'
    archive = directory / filename
    url = f'https://github.com/{REPO}/releases/download/v{version}/{filename}'
    release = os.environ['GITHUB_EVENT_NAME'] == 'release'
    if release:
        # Never rebuild at publication time. Verify the exact public asset against Git.
        archive.write_bytes(fetch(url))
    else:
        packed, = npm('pack', '--pack-destination', str(directory))
        check(packed['filename'] == filename and packed['integrity'] == expected['integrity'],
              'Candidate differs from the approved archive')
    blob = archive.read_bytes()
    sha = hashlib.sha256(blob).hexdigest()
    sri = 'sha512-' + base64.b64encode(hashlib.sha512(blob).digest()).decode()
    check(expected == dict(version=version, size=len(blob), sha256=sha, integrity=sri),
          'Unapproved archive digest or size')
    seen = set()
    with tarfile.open(archive, 'r:gz') as tar:
        for member in tar:
            name = member.name.removeprefix('package/')
            check(member.isfile() and member.name == 'package/' + name and name in allowed
                  and name not in seen, 'Invalid, unexpected or duplicate archive member')
            check(tar.extractfile(member).read() == (ROOT / name).read_bytes(), 'Packed bytes differ: ' + name)
            seen.add(name)
    check(seen == allowed, 'Incomplete archive')
    meta = npm('publish', '--dry-run', '--access=public', '--tag=latest', str(archive))[NAME]
    check(meta['name'] == NAME and meta['version'] == version and meta['integrity'] == sri
          and meta['size'] == len(blob) and meta['entryCount'] == len(seen), 'Archive metadata mismatch')
    check(archive.read_bytes() == blob, 'Archive changed during dry-run')

    # Read public metadata only. An existing version is never a publish candidate.
    doc = json.loads(fetch(REGISTRY + NAME.replace('/', '%2f')))
    check(doc['name'] == NAME and isinstance(doc.get('versions'), dict) and doc['versions'],
          'Wrong registry package or missing version history')
    previous = doc['versions'].get(version)
    if version in doc['versions']:
        check(previous['dist']['integrity'] == sri, 'Published version differs; bump the version')
        check(release or fetch(url) == blob, 'GitHub Release differs from rehearsal')
        check(fetch(f'{REGISTRY}{NAME}/-/{SLUG}-{version}.tgz') == blob, 'npm download differs from rehearsal')
        status = 'Already published: identical GitHub and npm bytes. No re-publish.'
    else:
        latest = doc['dist-tags']['latest']
        check(re.fullmatch(r'\d+\.\d+\.\d+', latest) and
              tuple(map(int, version.split('.'))) > tuple(map(int, latest.split('.'))),
              'Do not roll the latest dist-tag back to an older version')
        status = 'Release asset verified.' if release else 'Candidate built. Dry-run only.'
    with Path(os.environ['GITHUB_OUTPUT']).open('a', encoding='utf-8') as output:
        output.write(f'publish={str(release and previous is None).lower()}\nversion={version}\nsha256={sha}\n')
    summary = (f'### Verified archive: {NAME}@{version}\n\n{status}\n\n'
               f'- `{filename}`: {len(seen)} files, {len(blob)} bytes\n'
               f'- SHA-256: `{sha}`\n- npm integrity: `{sri}`\n')
    print(summary)
    with Path(os.environ['GITHUB_STEP_SUMMARY']).open('a', encoding='utf-8') as stream:
        stream.write(summary)


if __name__ == '__main__':
    check(sys.argv[1:] in (['preview'], ['dry-run']), 'Usage: rehearse.py preview|dry-run')
    package = manifest()
    if sys.argv[1] == 'dry-run':
        check_ref(package['version'])
        rehearse(package['version'], preview(package))
    else:
        preview(package)
