import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const MiB = 1024 * 1024
const limits = { java: 512, ghidra: 1024, jadx: 256, apktool: 128, wabt: 128 }
const repositories = {
  ghidra: 'NationalSecurityAgency/ghidra', jadx: '1013503897/jadx-headless-mcp',
  apktool: 'iBotPeaches/Apktool', wabt: 'WebAssembly/wabt',
}
const sha256 = /^[a-f0-9]{64}$/
const semver = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
function requireValid(ok, reason = 'release') {
  if (!ok) throw Error(reason)
}

// 元数据不跟随重定向；制品只接受固定仓库的精确地址和一次 GitHub 资产跳转。
async function request(url, signal, asset = false) {
  const options = { redirect: 'manual', signal, credentials: 'omit', headers: { 'Accept-Encoding': 'identity', 'User-Agent': 'dsh-rea-mode' } }
  let response = await fetch(url, options)
  if (asset && [301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel()
    const target = new URL(response.headers.get('location'))
    requireValid(target.origin === 'https://release-assets.githubusercontent.com' && !target.username && !target.password &&
      /^\/github-production-release-asset\/\d+\/[\da-f-]+$/i.test(target.pathname) && !target.hash, 'source')
    url = target.href
    response = await fetch(url, options)
  }
  if (response.status !== 200 || !response.body || response.redirected || (response.url && response.url !== url) ||
      ![null, 'identity'].includes(response.headers.get('content-encoding'))) {
    await response.body?.cancel()
    throw Error('download')
  }
  return response
}

async function metadata(url, signal) {
  const response = await request(url, signal)
  let size = 0
  const chunks = []
  for await (const chunk of response.body) {
    requireValid((size += chunk.length) <= 2 * MiB, 'size')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function temurin(signal) {
  const api = 'https://api.adoptium.net/v3'
  const { most_recent_lts: major } = await metadata(`${api}/info/available_releases`, signal)
  requireValid(Number.isInteger(major) && major >= 17 && major < 1000)
  const items = await metadata(`${api}/assets/latest/${major}/hotspot?architecture=x64&image_type=jdk&os=windows`, signal)
  requireValid(Array.isArray(items) && items.length === 1)
  const { name, link, checksum, size } = items[0].binary.package
  const match = /^OpenJDK(\d+)U-jdk_x64_windows_hotspot_(\d{1,6}(?:\.\d{1,6}){0,3})_(\d{1,6})\.zip$/.exec(name)
  requireValid(match && match[1] === String(major) && match[2].split('.')[0] === String(major))
  const [, , version, build] = match
  const folder = `jdk-${version}+${build}`
  requireValid(link === `https://github.com/adoptium/temurin${major}-binaries/releases/download/${encodeURIComponent(folder)}/${name}`)
  return { version, folder, name, size, digest: checksum, url: link }
}

async function github(id, release, signal) {
  if (id === 'jadx') requireValid(typeof release?.version === 'string' && semver.test(release.version) &&
    typeof release.digest === 'string' && sha256.test(release.digest))
  const repo = repositories[id]
  const endpoint = id === 'jadx' ? `tags/v${release.version}` : 'latest'
  const info = await metadata(`https://api.github.com/repos/${repo}/releases/${endpoint}`, signal)
  const { tag_name: tag, assets } = info
  requireValid(info.draft === false && info.prerelease === false && typeof tag === 'string' && Array.isArray(assets))
  let version, folder, matches
  if (id === 'ghidra') {
    version = /^Ghidra_(\d{1,6}\.\d{1,6}(?:\.\d{1,6})?)_build$/.exec(tag)?.[1]
    requireValid(version)
    folder = `ghidra_${version}_PUBLIC`
    matches = assets.filter(a => a.name?.startsWith(`${folder}_`) && /^\d{8}\.zip$/.test(a.name.slice(folder.length + 1)))
  } else {
    version = id === 'wabt' ? tag : tag?.slice(1)
    requireValid(semver.test(version) && (id === 'wabt' || tag === `v${version}`))
    if (id === 'wabt') {
      requireValid(Number(/^1\.0\.(\d+)$/.exec(version)?.[1]) >= 42, 'incompatible')
      folder = `wabt-${version}`
    }
    const name = id === 'wabt' ? `${folder}-windows-x64.tar.gz` :
      id === 'jadx' ? `jadx-headless-mcp-${version}-all.jar` : `apktool_${version}.jar`
    matches = assets.filter(a => a.name === name)
  }
  requireValid(matches.length === 1 && matches[0].state === 'uploaded')
  const { name, size, browser_download_url: url } = matches[0]
  const digest = /^sha256:([a-f0-9]{64})$/.exec(matches[0].digest)?.[1]
  requireValid(url === `https://github.com/${repo}/releases/download/${tag}/${name}`, 'source')
  if (id === 'jadx') requireValid(release.version === version && release.digest === digest, 'digest')
  return { name, version, size, url, digest, folder }
}

async function download(file, asset, signal) {
  const response = await request(asset.url, signal, true)
  const length = response.headers.get('content-length')
  if (length !== null && length !== String(asset.size)) {
    await response.body.cancel()
    throw Error('size')
  }
  const hash = createHash('sha256')
  const handle = await fs.open(file, 'wx+')
  let size = 0
  try {
    for await (const chunk of response.body) {
      signal.throwIfAborted()
      requireValid((size += chunk.length) <= asset.size, 'size')
      hash.update(chunk)
      await handle.writeFile(chunk)
    }
    requireValid(size === asset.size, 'size')
    requireValid(hash.digest('hex') === asset.digest, 'digest')
    const signature = asset.name.endsWith('.tar.gz') ? '1f8b08' : '504b0304'
    const header = Buffer.alloc(signature.length / 2)
    await handle.read(header, 0, header.length, 0)
    requireValid(header.toString('hex') === signature, 'archive')
  } finally { await handle.close() }
}

async function physical(file, directory = true, systemFile = false) {
  const stat = await fs.lstat(file)
  requireValid(!stat.isSymbolicLink() && (directory ? stat.isDirectory() : stat.isFile() && stat.size > 0 && (systemFile || stat.nlink === 1)) &&
    (await fs.realpath(file)).toLowerCase() === file.toLowerCase(), 'path')
  return stat
}

async function checkTree(dir) {
  let current = dir.slice(0, 3)
  for (const part of dir.slice(3).split('\\')) {
    current = path.join(current, part)
    await physical(current)
  }
}

async function ensureDirectory(dir) {
  try { await fs.mkdir(dir) } catch (error) { if (error.code !== 'EEXIST') throw error }
  await physical(dir)
}

// Windows bsdtar 的日期使用本机代码页。按原始字节逐行比对两份清单，
// 不解析本地化日期，不把有损解码、转义路径、短名别名或特殊文件当作普通文件。
function inventory(names, details, folder) {
  const rows = data => data.toString('latin1').replace(/\r?\n$/, '').split(/\r?\n/)
  const paths = rows(names), stats = rows(details)
  requireValid(paths.length === stats.length && paths.length <= 80000, 'archive')
  const files = [], seen = new Set(), nodes = new Map()
  let total = 0
  for (const [index, name] of paths.entries()) {
    const directory = name.endsWith('/')
    const parts = (directory ? name.slice(0, -1) : name).split('/')
    const mode = /^([d-])[rwx-]{9}\s+\d+\s+\d+\s+\d+\s+(\d+)\s+/.exec(stats[index])
    requireValid(mode && (mode[1] === 'd') === directory && stats[index].endsWith(` ${name}`) &&
      parts[0] === folder && (directory || parts.length > 1) && name.length <= 1024 && parts.length <= 64, 'archive')
    const size = Number(mode[2])
    requireValid(size <= 1024 * MiB && (total += size) <= 4 * 1024 * MiB && (!directory || !size), 'size')
    let relative = ''
    for (const [i, part] of parts.entries()) {
      requireValid(/^[\x20-\x7e]{1,255}$/.test(part) && !/[\\:"<>|?*]|~\d|[ .]$|^(?:con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(?:\s*\.|\s*$)/i.test(part), 'archive')
      relative = relative ? `${relative}\\${part}` : part
      const key = relative.toLowerCase(), last = i === parts.length - 1
      const previous = nodes.get(key)
      requireValid(previous === undefined || (previous === relative && (!last || directory)), 'duplicate')
      nodes.set(key, last && !directory ? null : relative)
      requireValid(nodes.size <= 80000, 'size')
      if (last) {
        requireValid(!seen.has(key), 'duplicate')
        seen.add(key)
      }
    }
    if (!directory) files.push({ relative, size })
  }
  requireValid(files.length > 0, 'archive')
  return { files, directories: [...nodes.values()].filter(Boolean) }
}

// 只让系统 tar 输出内容，绝不让归档自行创建路径、链接、权限或 ADS。
async function unpack(stage, folder, signal) {
  const system = process.env.SystemRoot
  requireValid(/^[a-z]:\\Windows$/i.test(system), 'system')
  const bin = path.join(system, 'System32'), tar = path.join(bin, 'tar.exe')
  await checkTree(bin)
  await physical(tar, false, true) // Windows 系统组件可能另有 WinSxS 硬链接。
  const options = { windowsHide: true, cwd: stage, signal, timeout: 300000,
    env: { SystemRoot: system, WINDIR: system, PATH: bin, TEMP: stage, TMP: stage } }
  async function list(flag) {
    const { stdout, stderr } = await run(tar, ['--numeric-owner', flag, 'archive'], { ...options, encoding: 'buffer', maxBuffer: 24 * MiB })
    requireValid(!stderr.length, 'archive')
    return stdout
  }
  const { files, directories } = inventory(await list('-tf'), await list('-tvf'), folder)
  for (const dir of directories) {
    signal.throwIfAborted()
    await fs.mkdir(path.join(stage, dir))
  }
  const child = spawn(tar, ['-xOf', 'archive'], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
  let warned = false
  child.stderr.on('data', () => { warned = true })
  const closed = once(child, 'close').catch(() => [null])
  const output = child.stdout[Symbol.asyncIterator]()
  let pending = Buffer.alloc(0)
  try {
    for (const { relative, size } of files) {
      signal.throwIfAborted()
      const handle = await fs.open(path.join(stage, relative), 'wx')
      try {
        let remaining = size
        while (remaining) {
          if (!pending.length) pending = (await output.next()).value
          requireValid(pending?.length, 'archive')
          const chunk = pending.subarray(0, remaining)
          await handle.writeFile(chunk)
          pending = pending.subarray(chunk.length)
          remaining -= chunk.length
        }
      } finally { await handle.close() }
    }
    requireValid(!pending.length && (await output.next()).done && (await closed)[0] === 0 && !warned, 'archive')
  } finally {
    if (child.exitCode === null) child.kill()
    await closed
  }
}

// 对应 REA 的版本探测与资源解码两种调用。只使用主控已核验的 JAVA_HOME；
// 不回退 PATH，不找其他 JAR，不转发 %*，不接受任意 Java 选项或子命令。
function launcher(jar) {
  const java = `"%JAVA_HOME%\\bin\\java.exe" -Xmx1024M -Duser.language=en -Dfile.encoding=UTF8 -jar "%~dp0${jar}"`
  return [
    '@echo off', 'setlocal DisableDelayedExpansion', 'if not defined JAVA_HOME exit /b 2',
    'set "JAVA_TOOL_OPTIONS="', 'set "_JAVA_OPTIONS="', 'set "JDK_JAVA_OPTIONS="',
    'if "%~1"=="--version" goto version', 'if not "%~1"=="d" exit /b 2',
    'if not "%~2"=="--no-src" exit /b 2', 'if not "%~3"=="-f" exit /b 2',
    'if not "%~4"=="-o" exit /b 2', 'if not "%~6"=="--frame-path" exit /b 2',
    'if "%~5"=="" exit /b 2', 'if "%~7"=="" exit /b 2', 'if "%~8"=="" exit /b 2', 'if not "%~9"=="" exit /b 2',
    `${java} d --no-src -f -o "%~5" --frame-path "%~7" "%~8"`, 'exit /b %errorlevel%',
    ':version', 'if not "%~2"=="" exit /b 2', `${java} --version`, 'exit /b %errorlevel%', '',
  ].join('\r\n')
}

async function verify(id, dir, asset) {
  const file = name => path.join(dir, name)
  const check = name => physical(file(name), false)
  const text = async name => {
    requireValid((await check(name)).size <= 65536, 'size')
    return fs.readFile(file(name), 'utf8')
  }
  await physical(dir)
  if (id === 'java') {
    await check('bin/java.exe')
    await check('bin/javac.exe')
    requireValid(/^JAVA_VERSION="([\d.]+)"$/m.exec(await text('release'))?.[1] === asset.version, 'identity')
  } else if (id === 'ghidra') {
    await check('support/analyzeHeadless.bat')
    const props = await text('Ghidra/application.properties')
    requireValid(/^application\.name=Ghidra$/m.test(props) && /^application\.version=([\d.]+)$/m.exec(props)?.[1] === asset.version, 'identity')
  } else if (id === 'wabt') {
    for (const exe of ['wasm-validate.exe', 'wasm-objdump.exe', 'wasm2wat.exe']) await check(`bin/${exe}`)
    const config = await text('include/wabt/config.h')
    requireValid(/^#define WABT_VERSION_STRING "([\d.]+)"$/m.exec(config)?.[1] === asset.version, 'identity')
    return file('bin')
  } else {
    requireValid((await check(asset.name)).size === asset.size, 'size')
    if (id === 'jadx') return file(asset.name)
    requireValid(await text('apktool.cmd') === launcher(asset.name), 'launcher')
    return file('apktool.cmd')
  }
  return dir
}

export async function installPortable(id, { root, release, signal } = {}) {
  requireValid(process.platform === 'win32' && process.arch === 'x64' && typeof id === 'string' && Object.hasOwn(limits, id), 'component')
  const local = process.env.LOCALAPPDATA
  requireValid(/^[a-z]:\\[^:\x00-\x1f"<>|?*%!^&/]+$/i.test(local) && path.normalize(local) === local &&
    root === path.join(local, 'REA-Components'), 'path')
  const timeout = AbortSignal.timeout(20 * 60 * 1000)
  signal = signal ? AbortSignal.any([signal, timeout]) : timeout
  signal.throwIfAborted()
  await checkTree(local)
  const asset = id === 'java' ? await temurin(signal) : await github(id, release, signal)
  requireValid(typeof asset.digest === 'string' && sha256.test(asset.digest), 'digest')
  requireValid(Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= limits[id] * MiB, 'size')
  signal.throwIfAborted()
  await checkTree(local)
  const base = path.join(root, id)
  await ensureDirectory(root)
  await ensureDirectory(base)
  const stage = await fs.mkdtemp(path.join(base, '.stage-'))
  const original = await physical(stage)
  async function owned() {
    await checkTree(base)
    const stat = await physical(stage)
    requireValid(stat.dev === original.dev && stat.ino === original.ino, 'path')
  }
  try {
    const source = path.join(stage, asset.folder ?? 'payload')
    if (!asset.folder) await fs.mkdir(source)
    const file = asset.folder ? path.join(stage, 'archive') : path.join(source, asset.name)
    await download(file, asset, signal)
    await owned()
    requireValid((await physical(file, false)).size === asset.size, 'size')
    if (asset.folder) await unpack(stage, asset.folder, signal)
    if (id === 'apktool') await fs.writeFile(path.join(source, 'apktool.cmd'), launcher(asset.name), { flag: 'wx' })
    await verify(id, source, asset)
    const { version, digest } = asset
    const target = path.join(base, `${version}-${digest.slice(0, 16)}-${randomBytes(6).toString('hex')}`)
    await owned()
    signal.throwIfAborted()
    // 同卷目录改名，Windows 不覆盖已存在的目录；提交之后不回收任何版本。
    await fs.rename(source, target)
    await checkTree(target)
    return { version, entry: await verify(id, target, asset), digest }
  } finally {
    await owned()
    await fs.rm(stage, { recursive: true, maxRetries: 3 })
  }
}
