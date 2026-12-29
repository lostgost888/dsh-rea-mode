import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { win32 as path } from 'node:path'
import { current } from './locations.js'

const specs = [
  ['java', 'Java JDK', 'JAVA_HOME', 'Eclipse Adoptium · Temurin 最新 LTS 官方 Windows x64 发行包'],
  ['ghidra', 'Ghidra', 'GHIDRA_INSTALL_DIR', 'NSA · Ghidra 官方公开发行包'],
  ['jadx', 'JADX Headless MCP', 'REA_JADX_MCP_JAR', 'JADX Headless MCP 官方发行包（由外部 REA 指定版本与摘要）'],
  ['apktool', 'Apktool', 'REA_APKTOOL_COMMAND', 'iBotPeaches · Apktool 官方 JAR 与本机启动入口'],
  ['wabt', 'WABT', 'REA_WABT_BIN_DIRECTORY', 'WebAssembly · WABT 官方 Windows x64 发行包'],
]
const vendors = ['Microsoft', 'Eclipse Adoptium', 'Java']
const inside = (file, dir) => dir && file.toLowerCase().startsWith(dir.toLowerCase() + '\\')

function local(value) {
  if (typeof value !== 'string' || !/^[a-z]:[\\/][^:\x00-\x1f"<>|?*]+$/i.test(value) ||
      value.split(/[\\/]/).some(s => /[ .]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))) throw Error('path')
  const file = path.normalize(value).replace(/\\$/, '')
  if (/\\(?:temp|tmp)(?:\\|$)/i.test(file) || [process.cwd(), tmpdir()].some(dir => inside(file + '\\', path.normalize(dir).replace(/\\$/, '')))) throw Error('path')
  return file
}

// 先逐级排除链接、目录联接，再比对系统返回的路径；不解析 PATH 或相对路径。
async function check(file, directory = false) {
  let current = file.slice(0, 3), stat
  for (const part of file.slice(3).split('\\')) {
    current = path.join(current, part)
    stat = await fs.lstat(current)
    if (stat.isSymbolicLink() || !(current === file && !directory ? stat.isFile() : stat.isDirectory())) throw Error('type')
  }
  if ((await fs.realpath(file)).toLowerCase() !== file.toLowerCase()) throw Error('redirect')
  return stat
}

async function optional(fn) {
  try { return await fn() } catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function metadata(file, files, limit = 65536) {
  const before = await check(file)
  if (before.size > limit) throw Error('size')
  const text = await fs.readFile(file, 'utf8')
  const after = await check(file)
  if (before.ino !== after.ino || before.ctimeMs !== after.ctimeMs || before.size !== after.size) throw Error('changed')
  files.push(file)
  return text
}

async function discover(id, dir, homes) {
  const found = []
  async function scan(folder, pattern, suffix = '') {
    if (!await optional(() => check(local(folder), true))) return
    for (const name of await fs.readdir(folder)) {
      if (pattern.test(name)) found.push(path.join(folder, name, suffix))
    }
  }
  if (id === 'java') {
    for (const home of homes) await scan(home, /^jdk-?\d[\w.+-]*$/i)
  } else if (dir) {
    const base = path.join(dir, id)
    if (id === 'ghidra') await scan(base, /^(current|ghidra_\d[\w.-]*)$/i)
    if (id === 'jadx') await scan(base, /^jadx-headless-mcp(?:-\d[\d.]*)?-all\.jar$/i)
    if (id === 'apktool') await scan(base, /^apktool\.(cmd|bat|exe)$/i)
    if (id === 'wabt') await scan(base, /^(current|wabt-\d[\w.-]*)$/i, 'bin')
  }
  if (found.length > 1) throw Error('ambiguous')
  return found[0]
}

// 只解析随已验证 REA 安装提供的发行声明；绝不 import 外部包或把声明当脚本执行。
async function jadxRelease(packageDir, files) {
  if (!packageDir) return null
  const text = await optional(() => metadata(path.join(local(packageDir), 'dist/android/JadxRelease.js'), files))
  const release = /export const JADX_RELEASE = Object\.freeze\(\{([^{}]+)\}\)/.exec(text)?.[1]
  const version = /\bversion:\s*"(\d{1,6}\.\d{1,6}\.\d{1,6})"/.exec(release)?.[1]
  const digest = /\bsha256:\s*"([a-f0-9]{64})"/.exec(release)?.[1]
  if (!version || !digest) return null
  const asset = `jadx-headless-mcp-${version}-all.jar`
  if (!release.includes(`"https://github.com/1013503897/jadx-headless-mcp/releases/download/v${version}/${asset}"`)) return null
  return { version, digest }
}

async function jadxVersion(release, entry) {
  if (!release) return null
  const before = await check(entry)
  if (before.size > 256 * 1024 * 1024) throw Error('size')
  const hash = createHash('sha256')
  const handle = await fs.open(entry, 'r')
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false, end: before.size - 1 })) hash.update(chunk)
  } finally { await handle.close() }
  const after = await check(entry)
  if (before.ino !== after.ino || before.ctimeMs !== after.ctimeMs || before.size !== after.size) throw Error('changed')
  return hash.digest('hex') === release.digest ? release.version : null
}

async function inspect(item, entry, files, java, release) {
  const at = suffix => path.join(entry, suffix)
  const requireFile = async file => {
    if (!(await check(file)).size) throw Error('empty')
    files.push(file)
  }
  item.status = 'detected'
  switch (item.id) {
    case 'java': {
      await requireFile(at('bin/java.exe'))
      await requireFile(at('bin/javac.exe'))
      const release = await metadata(at('release'), files)
      item.version = /^JAVA_VERSION="(\d[\d._+-]{0,40})"$/m.exec(release)?.[1] ?? null
      if (!item.version) throw Error('release')
      item.detail = '已核对 JDK 入口及 release。安装不会替换系统 JDK。'
      break
    }
    case 'ghidra': {
      await requireFile(at('support/analyzeHeadless.bat'))
      const props = await metadata(at('Ghidra/application.properties'), files)
      item.version = /^application\.version=(\d[\d.]{0,30})$/m.exec(props)?.[1] ?? null
      if (!item.version || !/^application\.name=Ghidra$/m.test(props)) throw Error('identity')
      const min = /^application\.java\.min=(\d+)$/m.exec(props)?.[1]
      const max = /^application\.java\.max=(\d*)$/m.exec(props)?.[1]
      item.detail = '未能核对安装包声明的 JDK 范围。'
      if (min && max !== undefined && java) {
        item.status = java < +min || (max && java > +max) ? 'incompatible' : 'compatible'
        item.detail = `安装包要求 JDK ≥ ${min}${max ? `、≤ ${max}` : ''}，检测到 ${java}；仅比较主版本，未测试 REA。`
      }
      break
    }
    case 'jadx': {
      if (!/^jadx-headless-mcp(?:-\d[\d.]*)?-all\.jar$/i.test(path.basename(entry))) throw Error('name')
      await requireFile(entry)
      item.version = await jadxVersion(release, entry)
      item.detail = 'JAR 摘要与当前 REA 发行声明一致，协议待 REA 核对。'
      if (!item.version) {
        item.status = 'unknown'
        item.detail = '未接入：不能用当前 REA 发行声明确认 JAR 版本和来源；不要安装同名 npm 包。'
      }
      if (java && java < 17) {
        item.status = 'incompatible'
        item.detail = 'REA 的 JADX 适配器要求 Java 17 或以上。'
      }
      break
    }
    case 'apktool': {
      if (!/^apktool\.(cmd|bat|exe)$/i.test(path.basename(entry))) throw Error('name')
      if (/\.exe$/i.test(entry)) await requireFile(entry)
      else {
        const wrapper = await metadata(entry, files)
        const jar = /-jar\s+"%~dp0(apktool(?:[_-](\d+\.\d+\.\d+))?\.jar)"/i.exec(wrapper)
        if (!jar) throw Error('launcher')
        await requireFile(path.join(path.dirname(entry), jar[1]))
        item.version = jar[2] ?? null
      }
      item.detail = item.version ? '版本取自启动器引用的同目录 JAR 文件名，未验证内部版本。' : '仅核对入口，无法静态确定版本。'
      break
    }
    case 'wabt': {
      for (const name of ['wasm-validate.exe', 'wasm-objdump.exe', 'wasm2wat.exe']) await requireFile(at(name))
      const config = path.basename(entry).toLowerCase() === 'bin' && await optional(() => metadata(at('../include/wabt/config.h'), files))
      item.version = /^#define WABT_VERSION_STRING "(\d+\.\d+\.\d+)"$/m.exec(config)?.[1] ?? null
      item.detail = 'REA 指南要求 ≥1.0.42 且 <1.1.0；仅检查发行元数据，三个工具实际版本须由 REA 核验。'
      if (item.version) item.status = Number(/^1\.0\.(\d+)$/.exec(item.version)?.[1]) >= 42 ? 'compatible' : 'incompatible'
      break
    }
  }
}

export async function detectComponents({ root, packageDir, env = process.env, managedRoot, candidate } = {}) {
  const items = [], engineEnv = {}, files = []
  let dir, manifest = {}, engineProblem = false
  try {
    if (root) {
      dir = path.join(local(root), 'engines')
      const text = await optional(() => metadata(path.join(dir, 'rea-ops.json'), files, 16384))
      if (text !== undefined) {
        const parsed = JSON.parse(text)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
            Object.keys(parsed).some(k => !specs.some(s => s[2] === k))) throw Error('manifest')
        manifest = parsed
      }
    }
  } catch { engineProblem = true; manifest = null }
  const pf = process.env.ProgramFiles
  const homes = /^[a-z]:\\Program Files$/i.test(pf) ? vendors.map(name => path.join(pf, name)) : []
  let release
  for (const [id, label, key, action] of specs) {
    const item = { id, label, version: null, status: 'missing', detail: `未在认可位置发现，请核对 ${key}。`,
      action, enabled: true }
    items.push(item)
    try {
      if (id === 'jadx') {
        item.enabled = false
        release = await jadxRelease(packageDir, files)
        item.enabled = !!release
        if (!release) item.action = '先安装或修复 REA，确认其要求的官方发行版本及摘要。'
      }
      if (['ghidra','jadx','apktool'].includes(id) && !engineEnv.JAVA_HOME) {
        item.enabled = false
        item.action = '请先安装或修复 JDK。'
      }
      const managed = candidate?.id === id ? candidate : await current(managedRoot, id)
      if (!manifest && !managed) {
        item.status = 'unknown'
        item.detail = '未接入：请核对外部安装根和 engines/rea-ops.json。'
        continue
      }
      const saved = !!manifest && Object.hasOwn(manifest, key)
      const raw = managed?.entry ?? (saved ? manifest[key] : env[key] ?? await discover(id, dir, homes))
      if (raw === undefined) continue
      const entry = local(raw)
      if (managed) {
        if (!managedRoot || !inside(entry, path.join(managedRoot, id))) throw Error('source')
        if (managed.pointer) files.push(managed.pointer)
        if (id === 'apktool' && (!engineEnv.JAVA_HOME || /[&|%()!^<>]/.test(engineEnv.JAVA_HOME + entry))) throw Error('java')
      } else if (!inside(entry, dir) && !(id === 'java' && (saved || homes.some(home => inside(entry, home))))) throw Error('source')
      const checked = []
      await inspect(item, entry, checked, parseInt(items[0].version, 10), release)
      if (managed && item.version !== managed.info.version) throw Error('version')
      files.push(...checked)
      if (item.status === 'incompatible' || item.status === 'unknown') engineProblem = true
      else engineEnv[key] = entry
    } catch (error) {
      engineProblem = true
      item.status = error.code === 'ENOENT' ? 'missing' : 'unknown'
      item.detail = `未接入：请核对 ${key} 的唯一来源、实体路径和安装文件。`
    }
  }
  return { items, engineEnv, files, engineProblem, release }
}
