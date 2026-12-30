import { realpathSync, lstatSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { win32 as path } from 'node:path'
import { tmpdir } from 'node:os'
import { detectComponents } from './components.js'
import { localPath } from './policy.js'
import { current, componentRoot } from './locations.js'

const { join, dirname, basename, normalize } = path
const run = promisify(execFile)
const require = createRequire(import.meta.url)
const reasons = {
  unconfigured: '未找到外部 REA。请点击安装或指定已安装的 npm 入口。',
  ambiguous: '发现多个候选。请在设置中指定唯一的 REA 启动器。',
  path: '入口不存在、无法访问、不是受支持的本机启动器，或安装路径发生重定向。',
  identity: '安装清单、来源、启动器或运行器签名未通过核对。',
  version: '外部启动器运行环境不符合 REA 的声明，或目录不支持所需的空状态接口。',
  changed: '检测期间安装文件发生变化，请重试。',
}
const entryReview = '请点「重新扫描」复核；如需更换，请在设置中明确指定有效的 npm 启动器（rea.cmd）。'
const pathErrors = /^(?:ENOENT|ENOTDIR|EISDIR|ELOOP|EACCES|EPERM)$/

function file(pathname, max = Infinity) {
  if (!localPath(pathname)) throw Error('path')
  const file = normalize(pathname)
  const st = lstatSync(file, { bigint: true })
  if (!st.isFile() || st.size > max || realpathSync.native(file).toLowerCase() !== file.toLowerCase()) throw Error('path')
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
}

function exists(name) {
  try { return !!lstatSync(name, { throwIfNoEntry: false }) } catch { throw Error('path') }
}

function installationPath(value) {
  if (!localPath(value) || value.split(/[\\/]/).some(s => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))) throw Error('path')
  const target = normalize(value)
  for (const root of [process.cwd(), tmpdir()]) {
    const rel = path.relative(root, target)
    if (!path.isAbsolute(rel) && !rel.startsWith('..\\')) throw Error('path')
  }
  return target
}

export function reaVersion(pkg) {
  if (pkg?.name !== 'rea-agents' || !['scripts/rea.mjs', './scripts/rea.mjs'].includes(pkg.bin?.rea) ||
      typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(pkg.version)) throw Error('identity')
  return pkg.version
}

// Never execute a .cmd, run npx, or guess an interpreter by testing alternatives.
// Resolve the two standard npm shim layouts and their own adjacent-node/PATH rule.
export function npmLayout(entry, text) {
  if (!/^rea(?:-agents)?\.cmd$/i.test(basename(entry))) throw Error('path')
  const dir = dirname(entry), cache = basename(dir).toLowerCase() === '.bin'
  const tail = cache ? '..\\rea-agents\\scripts\\rea.mjs' : 'node_modules\\rea-agents\\scripts\\rea.mjs'
  const shim = text.replaceAll('/', '\\').toLowerCase()
  if (!shim.includes(`"%_prog%"  "%dp0%\\${tail}" %*`) || !shim.includes('if exist "%dp0%\\node.exe"') ||
      !shim.includes('set "_prog=node"') || !shim.includes('set "_prog=%dp0%\\node.exe"')) throw Error('identity')
  return { script: join(dir, tail), adjacent: join(dir, 'node.exe') }
}

async function discover(env) {
  if (env.REA_ENTRY) return { entry: env.REA_ENTRY, selection: '宿主启动环境提供的 REA_ENTRY' }
  // Only the user's npm installation locations, never a project's node_modules or a PATH-supplied REA.
  const globals = [env.APPDATA && join(env.APPDATA, 'npm'), env.ProgramFiles && join(env.ProgramFiles, 'nodejs')]
  const paths = new Set()
  for (const base of globals) if (base && localPath(base) && exists(join(base, 'rea.cmd'))) paths.add(join(base, 'rea.cmd'))
  if (!paths.size && env.LOCALAPPDATA && localPath(env.LOCALAPPDATA)) {
    const cache = join(env.LOCALAPPDATA, 'npm-cache', '_npx')
    if (exists(cache)) {
      if (realpathSync.native(cache).toLowerCase() !== normalize(cache).toLowerCase()) throw Error('path')
      for (const dir of await readdir(cache, { withFileTypes: true })) {
        if (!dir.isDirectory() || !/^[a-f0-9]{16}$/i.test(dir.name)) continue
        const shim = join(cache, dir.name, 'node_modules', '.bin', 'rea.cmd')
        if (exists(shim)) paths.add(shim)
        if (paths.size > 1) break
      }
    }
  }
  if (!paths.size) throw Error('unconfigured')
  if (paths.size > 1) throw Error('ambiguous')
  return { entry: [...paths][0], selection: '自动识别的本机 npm 安装' }
}

function shimRuntime(adjacent, env) {
  if (exists(adjacent)) return adjacent
  for (const dir of (env.PATH ?? '').split(';')) {
    if (!dir) continue
    if (!localPath(dir)) throw Error('path')
    const candidate = join(dir, 'node.exe')
    if (exists(candidate)) return candidate
  }
  throw Error('path')
}

// Read the signed PE version, never run the discovered binary to ask for its identity.
export async function signedVersion(executable) {
  const system = process.env.SystemRoot
  if (!localPath(system) || basename(executable).toLowerCase() !== 'node.exe') throw Error('identity')
  const ps = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = `$ErrorActionPreference='Stop'; $f=$env:REA_CHECK_FILE;
    $s=Get-AuthenticodeSignature -LiteralPath $f;
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne 'OpenJS Foundation') {exit 2};
    (Get-Item -LiteralPath $f).VersionInfo.ProductVersion`
  const { stdout } = await run(ps, ['-NoLogo','-NoProfile','-NonInteractive','-Command',script], {
    windowsHide: true, cwd: dirname(ps), timeout: 10000, maxBuffer: 4096,
    env: { SystemRoot: system, WINDIR: system, PATH: join(system, 'System32'), REA_CHECK_FILE: executable,
      PSModulePath: join(dirname(ps), 'Modules') },
  }).catch(() => { throw Error('identity') })
  return stdout.trim()
}

export function registryRelease(lock, version) {
  const item = lock?.packages?.['node_modules/rea-agents']
  return item?.version === version && item.resolved === `https://registry.npmjs.org/rea-agents/-/rea-agents-${version}.tgz` &&
    typeof item.integrity === 'string' && /^sha512-[a-zA-Z0-9+/]{86}==$/.test(item.integrity)
}

// No client configuration is scanned. An old, owner-approved DSH stdio pair is
// treated as a single external command, never as two editable path preferences.
async function resolveEndpoint({ entry, previous, managed }, env, track, item, source) {
  let script, executable
  if (!entry && previous && !managed) {
    source.selection = '本插件原有的外部 stdio 注册'
    source.risk = '旧 stdio 注册依赖原有路径；移动 Node 或 REA 安装、清理相关缓存后可能失效。'
    script = installationPath(previous.scriptPath)
    executable = installationPath(previous.nodePath)
    entry = script
  } else {
    const chosen = entry ? { entry, selection: '所有者指定的 npm 入口' } :
      managed ? {entry: managed.entry, selection: '已通过官方安装流程接入的本机 REA'} : await discover(env)
    source.selection = chosen.selection
    if (!managed && localPath(chosen.entry) && normalize(chosen.entry).split(path.sep).some(part => part.toLowerCase() === '_npx')) {
      source.selection += '（npm 缓存）'
      source.risk = '此入口依赖外部 npm 缓存；清理缓存或移动 Node 后可能失效。'
    }
    if (managed?.pointer) track(managed.pointer)
    entry = installationPath(chosen.entry)
    const layout = npmLayout(entry, await readFile(track(entry, 16384), 'utf8'))
    script = layout.script
    executable = installationPath(shimRuntime(layout.adjacent, env))
  }
  const packageDir = dirname(dirname(script))
  if (basename(packageDir) !== 'rea-agents' || basename(dirname(packageDir)) !== 'node_modules' ||
      join(packageDir, 'scripts', 'rea.mjs') !== script) throw Error('path')
  track(script); track(executable)
  const json = async (name, limit) => JSON.parse(await readFile(track(name, limit), 'utf8'))
  const pkg = await json(join(packageDir, 'package.json'), 1024 * 1024)
  item.version = reaVersion(pkg)
  const modules = dirname(packageDir)
  const lock = [join(modules,'.package-lock.json'),join(dirname(modules),'package-lock.json')].find(exists)
  if (!lock) throw Error('identity')
  const saved = await json(lock, 8 * 1024 * 1024)
  if (!registryRelease(saved, item.version) || (managed && (managed.info.version !== item.version ||
    managed.info.digest !== saved.packages['node_modules/rea-agents'].integrity))) throw Error('identity')
  const catalog = await json(join(packageDir,'dist','mcp-catalog.json'), 16 * 1024 * 1024)
  const status = catalog.tools?.find(t => t.name === 'binary_session')?.inputSchema
  if (catalog.info?.name !== 'rea' || catalog.info.version !== item.version || status?.type !== 'object' ||
      (status.required !== undefined && (!Array.isArray(status.required) || status.required.length))) throw Error('version')
  const version = await signedVersion(executable)
  const host = createRequire(require.resolve('@deepseek-ai/dsh/package.json'))
  const semver = createRequire(host.resolve('@deepseek-ai/dsh-app-boot/package.json'))('semver')
  if (typeof pkg.engines?.node !== 'string' || !semver.satisfies(version, pkg.engines.node)) throw Error('version')
  item.status = 'compatible'
  item.detail = `外部启动器 ${version} 符合包声明，静态目录匹配；实际协议请看连接检测。`
  return { endpoint: entry, selection: source.selection, argv: [executable, script, 'mcp'], packageDir, version: item.version }
}

export function externalRoot(dir, env) {
  // Only use an installation-local component manifest; never derive it from Node.
  for (let i = 0; dir && i < 7; i++, dir = dirname(dir)) {
    if (basename(dir).toLowerCase() === 'rea') return dir
  }
  return localPath(env.USERPROFILE) ? join(env.USERPROFILE, '.rea') : undefined
}

export async function inspectInstallation(config = {}, env = process.env) {
  const item = { id: 'rea', label: 'REA MCP', version: null, enabled: true, status: 'missing', detail: '',
    action: '通过本机 npm 执行官方 REA setup，版本独立保存。不会替其他客户端注册 MCP 或安装技能。' }
  const managedRoot = localPath(env.LOCALAPPDATA) ? componentRoot(env) : undefined
  const expected = new Map()
  const track = (name, limit) => { expected.set(name, file(name,limit)); return name }
  const unchanged = () => {
    try { for (const [k,v] of expected) if (file(k) !== v) return false; return true } catch { return false }
  }
  const source = {}
  let error, launch
  try {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('path')
    const managed = config.entry ? undefined : config.candidate?.id === 'rea' ? config.candidate : await current(managedRoot, 'rea')
    launch = await resolveEndpoint({ ...config, managed }, env, track, item, source)
  } catch (e) {
    error = Object.hasOwn(reasons, e.message) ? e.message : pathErrors.test(e.code) ? 'path' : 'identity'
  }
  const previousDir = localPath(config.previous?.scriptPath) ? dirname(dirname(config.previous.scriptPath)) : undefined
  const root = externalRoot(previousDir ?? launch?.packageDir, env)
  const extra = await detectComponents({root, packageDir: launch?.packageDir, env, managedRoot, candidate: config.candidate})
  try { for (const f of extra.files) track(f) } catch { error = 'changed' }
  if (!unchanged()) error = 'changed'
  if (error) {
    item.status = error === 'unconfigured' ? 'missing' : error === 'version' ? 'incompatible' : 'unknown'
    item.detail = reasons[error]
  }
  if (source.risk) item.detail += ` ${source.risk} ${entryReview}`
  else if (error === 'unconfigured') item.detail += ` 若曾使用 npm 缓存入口，清理缓存后可能不再被发现。${entryReview}`
  else if (source.selection && (error === 'path' || error === 'changed')) item.detail += ` ${entryReview}`
  const outside = root => [...expected.keys()].every(file => {
    const rel = path.relative(root, file)
    return path.isAbsolute(rel) || rel.startsWith('..\\')
  })
  if (config.entry) {
    item.enabled = false
    item.action = '手动指定的入口不会被覆盖；请先清空入口，保存为自动检测。'
  }
  return { error, release: extra.release, components: [item, ...extra.items], endpoint: launch?.endpoint ?? '', selection: source.selection ?? item.detail,
    runtime: error ? null : { ...launch, unchanged, outside, engineEnv: extra.engineEnv, engineProblem: extra.engineProblem } }
}
