import test from 'node:test'
import assert from 'node:assert/strict'
import syncFs from 'node:fs'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { win32 as path } from 'node:path'
import { detectComponents } from '../src/components.js'
import { inspectInstallation } from '../src/discovery.js'

// 内存安装树；单测不接触用户环境中的安装、清单或临时目录。
const root = 'Q:\\external\\rea', packageDir = root + '\\rea-agents', dir = root + '\\engines'
const entries = {
  JAVA_HOME: 'Q:\\vendor\\jdk', GHIDRA_INSTALL_DIR: dir + '\\ghidra\\current',
  REA_JADX_MCP_JAR: dir + '\\jadx\\jadx-headless-mcp-all.jar',
  REA_APKTOOL_COMMAND: dir + '\\apktool\\apktool.cmd', REA_WABT_BIN_DIRECTORY: dir + '\\wabt\\wabt-9.9.9\\bin',
}
const detect = (env = {}) => detectComponents({ root, packageDir, env })
function fixture(t) {
  const files = new Map(), folders = new Set(), links = new Set()
  const put = (name, body = 'fixture') => {
    files.set(name, body)
    for (let p = path.dirname(name); p !== path.dirname(p); p = path.dirname(p)) folders.add(p)
  }
  const lstat = (p, { throwIfNoEntry = true } = {}) => {
    if (!files.has(p) && !folders.has(p)) {
      if (throwIfNoEntry) throw Object.assign(Error(`missing: ${p}`), { code: 'ENOENT' })
      return
    }
    return { size: files.get(p)?.length, isFile: () => files.has(p), isDirectory: () => folders.has(p), isSymbolicLink: () => links.has(p) }
  }
  t.mock.method(fs, 'lstat', async p => lstat(p))
  t.mock.method(fs, 'realpath', async p => p)
  t.mock.method(fs, 'readdir', async (p, options) => [...folders, ...files.keys()].filter(x => path.dirname(x) === p)
    .map(x => options?.withFileTypes ? { name: path.basename(x), isDirectory: () => folders.has(x) } : path.basename(x)))
  t.mock.method(fs, 'readFile', async p => files.get(p))
  t.mock.method(fs, 'open', async p => ({ createReadStream: () => [files.get(p)], close() {} }))
  const save = obj => put(dir + '\\rea-ops.json', JSON.stringify(obj))
  return { put, save, links, lstat, remove: p => files.delete(p) }
}
function installed(t) {
  const f = fixture(t), { put, save } = f
  save(entries)
  for (const name of ['java', 'javac']) put(entries.JAVA_HOME + `\\bin\\${name}.exe`)
  put(entries.JAVA_HOME + '\\release', 'JAVA_VERSION="27.0.3"\r\n')
  put(entries.GHIDRA_INSTALL_DIR + '\\support\\analyzeHeadless.bat')
  put(entries.GHIDRA_INSTALL_DIR + '\\Ghidra\\application.properties', 'application.name=Ghidra\napplication.version=15.3\napplication.java.min=26\napplication.java.max=28\n')
  put(entries.REA_JADX_MCP_JAR)
  const sha = createHash('sha256').update('fixture').digest('hex')
  put(packageDir + '\\dist\\android\\JadxRelease.js', `export const JADX_RELEASE = Object.freeze({version: "2.4.1", sha256: "${sha}", url: "https://github.com/1013503897/jadx-headless-mcp/releases/download/v2.4.1/jadx-headless-mcp-2.4.1-all.jar"});`)
  put(entries.REA_APKTOOL_COMMAND, 'java -jar "%~dp0apktool_8.2.4.jar" %*')
  put(dir + '\\apktool\\apktool_8.2.4.jar')
  for (const name of ['wasm-objdump', 'wasm-validate', 'wasm2wat']) put(entries.REA_WABT_BIN_DIRECTORY + `\\${name}.exe`)
  put(path.join(entries.REA_WABT_BIN_DIRECTORY, '../include/wabt/config.h'), '#define WABT_VERSION_STRING "1.0.55"')
  return f
}

test('清单优先、版本来自发行元数据、只返回文件及白名单变量', async t => {
  installed(t)
  const result = await detect({ PATH: '.', JAVA_HOME: 'secret', API_KEY: 'secret' })
  assert.deepEqual(result.engineEnv, entries)
  assert.equal(result.engineProblem, false)
  assert.deepEqual(result.items.map(x => x.version), ['27.0.3', '15.3', '2.4.1', '8.2.4', '1.0.55'])
  assert.equal(result.files.length, 14)
  assert.ok(result.files.every(x => path.isAbsolute(x) && !Object.values(entries).slice(0, 2).includes(x)))
  assert.doesNotMatch(JSON.stringify(result.items), /secret|Q:/)
  assert.ok(result.items.every(item => !('command' in item) && item.enabled && item.action))
})

test('缺少 JAR 时仅接受固定上游、数字版本和摘要，不使用任意 URL', async t => {
  const { put } = installed(t)
  const file = packageDir + '\\dist\\android\\JadxRelease.js'
  const release = `export const JADX_RELEASE = Object.freeze({version: "7.1.0", sha256: "${'a'.repeat(64)}", url: "https://github.com/1013503897/jadx-headless-mcp/releases/download/v7.1.0/jadx-headless-mcp-7.1.0-all.jar"});`
  put(file, release)
  const found = await detect()
  assert.equal(found.items[2].version, null)
  assert.equal(found.items[2].enabled, true)
  assert.deepEqual(found.release, { version: '7.1.0', digest:'a'.repeat(64) })
  put(file, release.replace('github.com', 'example.invalid'))
  assert.equal((await detect()).items[2].enabled, false)
})

test('JDK 超过包声明上限、WABT 超出文档范围、JAR 身份不符均不注入', async t => {
  const { put } = installed(t)
  put(entries.JAVA_HOME + '\\release', 'JAVA_VERSION="29"')
  put(entries.REA_JADX_MCP_JAR, 'changed')
  put(path.join(entries.REA_WABT_BIN_DIRECTORY, '../include/wabt/config.h'), '#define WABT_VERSION_STRING "1.1.0"')
  const { items, engineEnv, engineProblem } = await detect()
  assert.deepEqual(items.map(x => x.status), ['detected', 'incompatible', 'unknown', 'detected', 'incompatible'])
  assert.equal(items[2].version, null)
  assert.deepEqual(Object.keys(engineEnv), ['JAVA_HOME', 'REA_APKTOOL_COMMAND'])
  assert.equal(engineProblem, true)
})

test('仅在专用目录发现唯一入口，拒绝目录联接、重名和相对 PATH', async t => {
  const { links, save, put } = installed(t)
  save({ JAVA_HOME: entries.JAVA_HOME })
  assert.deepEqual((await detect({ PATH: '.;Q:\\elsewhere' })).engineEnv, entries)
  links.add(dir + '\\ghidra')
  put(dir + '\\apktool\\apktool.exe')
  const result = await detect({ REA_JADX_MCP_JAR: 'Q:\\elsewhere\\jadx-headless-mcp-all.jar' })
  assert.deepEqual(Object.keys(result.engineEnv), ['JAVA_HOME', 'REA_WABT_BIN_DIRECTORY'])
  assert.equal(result.engineProblem, true)
})

test('非法配置不回显、不注入，空安装不报故障', async t => {
  const { save } = fixture(t)
  const empty = await detectComponents({ env: {} })
  assert.ok(empty.items.every(x => x.status === 'missing'))
  assert.equal(empty.engineProblem, false)
  for (const bad of ['.\\secret', '\\\\host\\secret', 'Q:\\secret:ads', dir + '\\..\\secret', 'Q:\\secret\\NUL']) {
    const result = await detect({ JAVA_HOME: bad, REA_APKTOOL_COMMAND: bad })
    assert.deepEqual(result.engineEnv, {})
    assert.equal(result.engineProblem, true)
    assert.doesNotMatch(JSON.stringify(result), /secret/)
  }
  save({ API_KEY: 'secret' })
  const result = await detect()
  assert.equal(result.engineProblem, true)
  assert.deepEqual(result.engineEnv, {})
  assert.doesNotMatch(JSON.stringify(result), /secret/)
})

function entryFixture(t) {
  const f = fixture(t)
  t.mock.method(syncFs, 'lstatSync', f.lstat)
  t.mock.method(syncFs.realpathSync, 'native', p => p)
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  const arch = Object.getOwnPropertyDescriptor(process, 'arch')
  Object.defineProperties(process, { platform: { value: 'win32' }, arch: { value: 'x64' } })
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    Object.defineProperties(process, { platform, arch })
  })
  return f
}

const legacy = {
  scriptPath: path.normalize('Q:/private-fixture/rea/node_modules/rea-agents/scripts/rea.mjs'),
  nodePath: path.normalize('Q:/private-fixture/node/node.exe'),
}
const cacheEnv = { LOCALAPPDATA: 'Q:/private-fixture/local' }
const cacheDir = path.join(cacheEnv.LOCALAPPDATA, 'npm-cache', '_npx', '0123456789abcdef', 'node_modules', '.bin')
const cacheShim = path.join(cacheDir, 'rea.cmd')
const npmShim = [
  'IF EXIST "%dp0%/node.exe" (', 'SET "_prog=%dp0%/node.exe"', 'SET "_prog=node"',
  '"%_prog%"  "%dp0%/../rea-agents/scripts/rea.mjs" %*',
].join('\n')

function assertPathFailure(scan) {
  assert.equal(scan.error, 'path')
  assert.equal(scan.runtime, null)
  assert.equal(scan.endpoint, '')
  assert.match(scan.components[0].detail, /入口不存在/)
  assert.match(scan.components[0].detail, /重新扫描.*指定.*启动器/)
  assert.doesNotMatch(JSON.stringify([scan.selection, scan.components[0]]), /private-fixture/)
}

test('旧 stdio 的脚本或 Node 移走后提示路径失效，也不回退到自动发现', async t => {
  const { put } = entryFixture(t)
  put(cacheShim, '不应读取的下一来源')
  for (const file of [null, legacy.scriptPath]) {
    if (file) put(file)
    const scan = await inspectInstallation({ previous: legacy }, cacheEnv)
    assertPathFailure(scan)
    assert.match(scan.selection, /原有的外部 stdio/)
    assert.match(scan.components[0].detail, /移动 Node/)
  }
})

test('自动发现的缓存入口缺目标文件不误报身份，重扫可见真实身份不符或已清理', async t => {
  const { put, remove } = entryFixture(t)
  put(cacheShim, npmShim)
  put(path.join(cacheDir, 'node.exe'))
  const scan = await inspectInstallation({}, cacheEnv)
  assertPathFailure(scan)
  assert.match(scan.selection, /npm 缓存/)
  assert.match(scan.components[0].detail, /清理缓存/)

  put(cacheShim, '伪造启动器')
  const identity = await inspectInstallation({}, cacheEnv)
  assert.equal(identity.error, 'identity')
  assert.equal(identity.runtime, null)
  assert.match(identity.components[0].detail, /签名未通过核对/)
  assert.doesNotMatch(identity.components[0].detail, /入口不存在|private-fixture/)

  remove(cacheShim)
  const cleared = await inspectInstallation({}, cacheEnv)
  assert.equal(cleared.error, 'unconfigured')
  assert.equal(cleared.runtime, null)
  assert.match(cleared.components[0].detail, /若曾使用 npm 缓存入口.*重新扫描/)
})

test('手动指定的缓存入口失效时优先于旧 stdio 并保留手动来源', async t => {
  entryFixture(t)
  const scan = await inspectInstallation({ entry: cacheShim, previous: legacy }, cacheEnv)
  assertPathFailure(scan)
  assert.match(scan.selection, /所有者指定.*缓存/)
  assert.match(scan.components[0].detail, /清理缓存/)
  assert.equal(scan.components[0].enabled, false)
})
