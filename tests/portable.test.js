import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { tmpdir } from 'node:os'
import { installPortable } from '../src/portable.js'

const enabled = process.platform === 'win32' && process.arch === 'x64'
const windows = (name, fn) => test(name, { skip: !enabled }, fn)
const hash = data => createHash('sha256').update(data).digest('hex')
const jar = Buffer.from('PK\x03\x04synthetic')
const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/123/abc-123?test'
const repos = { jadx: '1013503897/jadx-headless-mcp', apktool: 'iBotPeaches/Apktool', ghidra: 'NationalSecurityAgency/ghidra', wabt: 'WebAssembly/wabt' }

// 只用本地合成文件，所有网络请求均由精确 URL 表截断；从不运行组件或脚本。
async function fixture(t) {
  const scratch = await fs.realpath(tmpdir())
  const local = await fs.mkdtemp(path.join(scratch, 'rea-合成 目录-'))
  const before = process.env.LOCALAPPDATA
  const root = path.join(local, 'REA-Components')
  process.env.LOCALAPPDATA = local
  t.after(async () => {
    if (before === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = before
    assert.equal(path.dirname(local), path.resolve(scratch))
    assert.equal(await fs.realpath(local), local)
    await fs.rm(local, { recursive: true, maxRetries: 2 })
  })
  const routes = new Map(), calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url)
    assert.equal(options.redirect, 'manual')
    assert.ok(routes.has(url), '禁止外部请求：' + url)
    return routes.get(url)()
  })
  function release(id, tag, name, data = jar) {
    const url = `https://github.com/${repos[id]}/releases/download/${tag}/${name}`
    const asset = { name, size: data.length, state: 'uploaded', digest: `sha256:${hash(data)}`, browser_download_url: url }
    const info = { tag_name: tag, draft: false, prerelease: false, assets: [asset] }
    const api = `https://api.github.com/repos/${repos[id]}/releases/${id === 'jadx' ? 'tags/' + tag : 'latest'}`
    routes.set(api, () => Response.json(info))
    routes.set(url, () => Response.redirect(cdn))
    routes.set(cdn, () => new Response(data))
    return { asset, info, url, api }
  }
  async function archive(folder, files, ext = 'zip') {
    const input = await fs.mkdtemp(path.join(local, 'src-'))
    for (const [name, contents] of Object.entries(files)) {
      const target = path.join(input, folder, name)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, contents)
    }
    execFileSync(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-acf', `fixture.${ext}`, folder], { cwd: input, windowsHide: true })
    return fs.readFile(path.join(input, `fixture.${ext}`))
  }
  return { root, local, routes, release, calls, archive }
}

windows('JADX 严格跟随 REA 指定 tag 和摘要；重复安装保留原版和其他目录', async t => {
  const { root, release, calls } = await fixture(t)
  const version = '7.11.5', name = `jadx-headless-mcp-${version}-all.jar`
  const { api, url } = release('jadx', `v${version}`, name)
  const options = { root, release: { version, digest: hash(jar) } }
  const base = path.join(root, 'jadx')
  await fs.mkdir(path.join(base, 'owned-by-user'), { recursive: true })
  const result = await installPortable('jadx', options)
  assert.deepEqual(calls, [api, url, cdn])
  assert.equal(result.version, version)
  assert.equal(result.digest, hash(jar))
  assert.equal(path.basename(result.entry), name)
  assert.equal(path.dirname(path.dirname(result.entry)), base)
  assert.match(path.basename(path.dirname(result.entry)), /^7\.11\.5-[a-f0-9]{16}-[a-f0-9]{12}$/)
  const next = await installPortable('jadx', options)
  assert.notEqual(result.entry, next.entry)
  assert.deepEqual(await fs.readFile(result.entry), jar)
  assert.deepEqual((await fs.readdir(base)).sort(), ['owned-by-user', ...[result, next].map(r => path.basename(path.dirname(r.entry)))].sort())
})

windows('Apktool 启动器固定使用受检 JDK、同目录版本 JAR 和限定的参数', async t => {
  const { root, release } = await fixture(t)
  release('apktool', 'v5.8.3', 'apktool_5.8.3.jar')
  const result = await installPortable('apktool', { root })
  const cmd = await fs.readFile(result.entry, 'ascii')
  assert.equal(path.basename(result.entry), 'apktool.cmd')
  assert.match(cmd, /"%JAVA_HOME%\\bin\\java\.exe" .* -jar "%~dp0apktool_5\.8\.3\.jar" --version/)
  assert.doesNotMatch(cmd, /%\*|\bcall\b|\bstart\b|powershell|cmd\.exe|%PATH%/i)
  assert.deepEqual(await fs.readFile(path.join(path.dirname(result.entry), 'apktool_5.8.3.jar')), jar)
})

windows('动态 Temurin LTS：校验官方 URL、校验和、ZIP、目录及 release，二进制不被转码', async t => {
  const { root, routes, archive } = await fixture(t)
  const data = Buffer.from([0, 255, 10, 13, 26, 128])
  const zip = await archive('jdk-29.0.1.2+7', { 'bin/java.exe': data, 'bin/javac.exe': 'fake', release: 'JAVA_VERSION="29.0.1.2"\r\n' })
  const name = 'OpenJDK29U-jdk_x64_windows_hotspot_29.0.1.2_7.zip'
  const link = `https://github.com/adoptium/temurin29-binaries/releases/download/jdk-29.0.1.2%2B7/${name}`
  const item = { name, link, size: zip.length, checksum: hash(zip) }
  routes.set('https://api.adoptium.net/v3/info/available_releases', () => Response.json({ most_recent_lts: 29 }))
  routes.set('https://api.adoptium.net/v3/assets/latest/29/hotspot?architecture=x64&image_type=jdk&os=windows', () => Response.json([{ binary: { package: item } }]))
  routes.set(link, () => new Response(zip))
  const result = await installPortable('java', { root })
  assert.equal(result.version, '29.0.1.2')
  assert.equal(result.digest, item.checksum)
  assert.deepEqual(await fs.readFile(path.join(result.entry, 'bin/java.exe')), data)
  item.link = link.replace('adoptium', 'others')
  await assert.rejects(installPortable('java', { root }), /release/)
})

windows('Ghidra ZIP 与 WABT tar.gz：剥离发行顶层，校验身份、范围及完整入口', async t => {
  const { root, release, archive } = await fixture(t)
  const props = 'application.name=Ghidra\r\napplication.version=13.4.1\r\n'
  const zip = await archive('ghidra_13.4.1_PUBLIC', { 'Ghidra/application.properties': props, 'support/analyzeHeadless.bat': 'fake', 'docs/1 2.txt': '', 'docs/next': 'abc' })
  release('ghidra', 'Ghidra_13.4.1_build', 'ghidra_13.4.1_PUBLIC_20271022.zip', zip)
  const ghidra = await installPortable('ghidra', { root })
  assert.equal(ghidra.version, '13.4.1')
  assert.equal(await fs.readFile(path.join(ghidra.entry, 'docs/next'), 'utf8'), 'abc')
  const contents = { 'bin/wasm-validate.exe': 'fake', 'bin/wasm2wat.exe': 'fake', 'bin/wasm-objdump.exe': 'fake', 'include/wabt/config.h': '#define WABT_VERSION_STRING "1.0.56"' }
  const tgz = await archive('wabt-1.0.56', contents, 'tar.gz')
  release('wabt', '1.0.56', 'wabt-1.0.56-windows-x64.tar.gz', tgz)
  const wabt = await installPortable('wabt', { root })
  assert.equal(path.basename(wabt.entry), 'bin')
  assert.equal(wabt.version, '1.0.56')
  for (const version of ['1.0.41', '1.1.0']) {
    release('wabt', version, `wabt-${version}-windows-x64.tar.gz`, tgz)
    await assert.rejects(installPortable('wabt', { root }), /incompatible/)
  }
  release('wabt', '1.0.57', 'wabt-1.0.57-windows-x64.tar.gz', await archive('wabt-1.0.57', contents, 'tar.gz'))
  await assert.rejects(installPortable('wabt', { root }), /identity/)
  assert.deepEqual(await fs.readdir(path.join(root, 'wabt')), [path.basename(path.dirname(wabt.entry))])
})

windows('拒绝非法 id、任意根、未授权 tag、重定向、伪造来源及不一致的摘要/大小；失败清理', async t => {
  const { root, release, routes, calls } = await fixture(t)
  await assert.rejects(installPortable('__proto__', { root }), /component/)
  await assert.rejects(installPortable('jadx', { root: root + '\\..' }), /path/)
  await assert.rejects(installPortable('jadx', { root, release: { version: '1.2.3/../', digest: hash(jar) } }), /release/)
  await assert.rejects(installPortable('apktool', { root, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.deepEqual(calls, [])
  release('jadx', 'v2.3.4', 'jadx-headless-mcp-2.3.4-all.jar')
  await assert.rejects(installPortable('jadx', { root, release: { version: '2.3.4', digest: '0'.repeat(64) } }), /digest/)
  assert.equal(calls.length, 1)
  const make = () => release('apktool', 'v3.9.0', 'apktool_3.9.0.jar')
  const install = () => installPortable('apktool', { root })
  make().info.prerelease = true
  await assert.rejects(install(), /release/)
  make().asset.browser_download_url = 'https://github.com/other/project'
  await assert.rejects(install(), /source/)
  make().asset.size = 2 ** 31
  await assert.rejects(install(), /size/)
  const pair = make()
  pair.info.assets.push(pair.asset)
  await assert.rejects(install(), /release/)
  routes.set(make().url, () => Response.redirect('https://release-assets.githubusercontent.com.invalid/project'))
  await assert.rejects(install(), /source/)
  routes.set(make().url, () => new Response('error', { status: 404 }))
  await assert.rejects(install(), /download/)
  make().asset.size--
  await assert.rejects(install(), /size/)
  make().asset.digest = `sha256:${'a'.repeat(64)}`
  await assert.rejects(install(), /digest/)
  release('apktool', 'v3.9.0', 'apktool_3.9.0.jar', Buffer.from('not-jar'))
  await assert.rejects(install(), /archive/)
  assert.deepEqual(await fs.readdir(path.join(root, 'apktool')), [])
})

windows('拒绝组件目录联接，取消下载不留下已提交版本或暂存文件', async t => {
  const { root, local, release, routes } = await fixture(t)
  const { url } = release('apktool', 'v3.9.0', 'apktool_3.9.0.jar')
  const other = path.join(local, 'other'), base = path.join(root, 'apktool')
  await fs.mkdir(root)
  await fs.mkdir(other)
  await fs.symlink(other, base, 'junction')
  await assert.rejects(installPortable('apktool', { root }), /path/)
  assert.deepEqual(await fs.readdir(other), [])
  assert.equal(await fs.realpath(base), other)
  await fs.unlink(base)
  const controller = new AbortController()
  routes.set(url, () => { controller.abort(); return new Response(jar) })
  await assert.rejects(installPortable('apktool', { root, signal: controller.signal }), { name: 'AbortError' })
  assert.deepEqual(await fs.readdir(base), [])
})

windows('系统 tar 只列清单和输出内容：拒绝越界、链接、大小写重名、设备、ADS', async t => {
  const { root, release, archive } = await fixture(t)
  const zip = await archive('ghidra_13.2_PUBLIC', { 'docs/fileA.txt': 'a', 'docs/fileB.txt': 'b' })
  const check = async data => {
    release('ghidra', 'Ghidra_13.2_build', 'ghidra_13.2_PUBLIC_20270101.zip', data)
    await assert.rejects(installPortable('ghidra', { root }), /archive|duplicate/)
  }
  // 对合成 ZIP 的本地头和中心目录做等长替换，无需在磁盘创建非法 Windows 文件名。
  const from = 'docs/fileB.txt'
  for (const to of ['../xxfileB.txt', 'docs/FileA.txt', 'docs/a:ack.txt', 'docs/CON  .txt']) {
    assert.equal(from.length, to.length)
    await check(Buffer.from(zip.toString('latin1').replaceAll(from, to), 'latin1'))
  }
  const symlink = Buffer.from(zip)
  const header = symlink.lastIndexOf(Buffer.from('PK\x01\x02', 'latin1'))
  symlink[header + 5] = 3
  symlink.writeUInt16LE(0o120777, header + 40)
  await check(symlink)
  assert.deepEqual(await fs.readdir(path.join(root, 'ghidra')), [])
})
