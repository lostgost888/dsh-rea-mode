import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { invalidDispatchArgs, localPath, workspace, admitted, commandFor, samePolicy, registration } from '../src/policy.js'
import { inspectInstallation, npmLayout, reaVersion, registryRelease, externalRoot } from '../src/discovery.js'
import { ID } from '../presets/rea.js'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const packageName = '@lostgost/dsh-rea-mode'

test('只插入本包 Host 行，不覆盖或注入旧来源', () => {
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.deepEqual([...patch.matchAll(/- id: (\S+)/g)].map(m => m[1]), ['local-rea-mode-host'])
  assert.deepEqual([...patch.matchAll(/name: '([^']+)'/g)].map(m => m[1]), [packageName])
  assert.doesNotMatch(patch, /!!js|presets:|preset-rea-ops|mcp-client/)
})

test('公开身份一致；宿主和 OPS 使用兼容范围，不捆绑宿主、OPS 或 MCP 运行时', () => {
  const pkg = manifest
  const range = pkg.engines.dsh
  assert.equal(pkg.name, packageName)
  assert.notEqual(pkg.private, true)
  assert.equal(pkg.license, 'MIT')
  assert.deepEqual(pkg.publishConfig, { registry: 'https://registry.npmjs.org/', access: 'public', tag: 'latest' })
  assert.equal(range, '>=0.3.0-rc.2 <0.3.1-0 || >=0.4.0-rc.1 <0.4.1-0')
  for (const [name, value] of Object.entries(pkg.peerDependencies)) {
    if (/^@deepseek-ai\/dsh(-|$)/.test(name)) assert.equal(value, range, name)
  }
  assert.equal(pkg.peerDependencies['@deepseek-ai/schemastery'], '~3.20.0 || ~3.21.0')
  assert.match(pkg.peerDependencies['dsh-ops'], /^\^\d+\.\d+\.\d+$/)
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.bundleDependencies, undefined)
  assert.equal(pkg.bundledDependencies, undefined)
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.client.platform, 'web')
  const preset = readFileSync(new URL('../presets/rea.js', import.meta.url), 'utf8')
  const references = [...preset.matchAll(/name: '(@[^']+)'/g)].map(m => m[1])
  assert.deepEqual(references, ['ptc', 'ops', 'session'].map(subpath => `${packageName}/${subpath}`))
  for (const reference of references) {
    const exported = pkg.exports[reference.slice(packageName.length).replace(/^\//, './')]
    assert.ok(exported, reference)
    assert.ok(readFileSync(new URL(`../${exported.slice(2)}`, import.meta.url)).length)
  }
  const settings = readFileSync(new URL('../src/settings.js', import.meta.url), 'utf8')
  assert.ok(settings.includes(`const pkg = '${packageName}', namespace = 'localReaMode'`))
})

test('REA 识别包名和公开入口，不锁版本；拒绝伪造入口或无效元数据', () => {
  const pkg = { name: 'rea-agents', bin: { rea: 'scripts/rea.mjs' }, version: '7.2.0' }
  for (const version of ['6.8.0', '7.2.0', '15.2.3-rc.1+win']) {
    assert.equal(reaVersion({ ...pkg, version }), version)
  }
  assert.equal(reaVersion({ ...pkg, bin: { rea: './scripts/rea.mjs' } }), pkg.version)
  for (const bad of [null, {}, { name: 'other' }, { version: null }, { version: '' }, { version: 'a\nb' },
    { bin: {} }, { bin: { rea: '../scripts/rea.mjs' } }]) {
    assert.throws(() => reaVersion(bad && Object.keys(bad).length ? { ...pkg, ...bad } : bad), /identity/)
  }
})

test('只读取 npm 的真实入口布局，不从启动器拼接命令', () => {
  assert.equal(ID, 'rea')
  const stub = 'IF EXIST "%dp0%/node.exe" (SET "_prog=%dp0%/node.exe") ELSE (SET "_prog=node")\n"%_prog%"  "%dp0%/../rea-agents/scripts/rea.mjs" %*'
  const entry = 'C:/cache/node_modules/.bin/rea.cmd'
  assert.equal(npmLayout(entry, stub).script, 'C:\\cache\\node_modules\\rea-agents\\scripts\\rea.mjs')
  assert.throws(() => npmLayout('C:/cache/other.cmd',stub), /path/)
  assert.throws(() => npmLayout(entry,stub.replace('rea.mjs','other.js')), /identity/)
  const version='10.0.0', release={version, resolved:'https://registry.npmjs.org/rea-agents/-/rea-agents-10.0.0.tgz',integrity:'sha512-'+'a'.repeat(86)+'=='}
  const lock = { packages: {'node_modules/rea-agents':release} }
  assert.ok(registryRelease(lock, version))
  assert.equal(registryRelease(lock,'10.1.0'), false)
  release.resolved='https://example.org/rea-agents.tgz'
  assert.equal(registryRelease(lock, version), false)
})

test('从外部 npm 包目录发现原组件清单，不按解释器目录推导',()=>{
  assert.equal(externalRoot('D:\\utilities\\rea\\npm-cache\\_npx\\abcdefgh12345678\\node_modules\\rea-agents',{}),'D:\\utilities\\rea')
  assert.equal(externalRoot('C:\\global\\node_modules\\rea-agents',{USERPROFILE:'D:\\fixture'}),'D:\\fixture\\.rea')
})

const args = { description: '合成检查', prompt: '只读合成数据' }
test('插件只检查任务结构，省略或显式指定子任务模型都交给宿主', () => {
  for (const fields of [{}, { name: 'example' }, { provider: 'fixture-a', model: 'one' },
    { provider: 'fixture-b', model: 'two', reasoning_effort: 'adapter-defined' }]) {
    assert.equal(invalidDispatchArgs({ ...args, ...fields }), undefined)
  }
  for (const value of [null, false, [], {}, 'x', Object.create(args)]) assert.ok(invalidDispatchArgs(value))
  for (const key of Object.keys(args)) {
    for (const value of [undefined, '', '   ', false, null]) assert.ok(invalidDispatchArgs({ ...args, [key]: value }))
  }
})

test('不接受改写目标或额外注入运行参数', () => {
  for (const key of ['agent_preset', 'preset', 'agentPreset', 'cwd', 'env', 'toolName', 'maxDepth', 'shell', '__proto__']) {
    assert.ok(invalidDispatchArgs({ ...args, [key]: 'rea' }))
  }
})

test('不接受相对、网络、特殊设备、数据流和未配置的路径', async () => {
  assert.ok(localPath('D:/受信程序/rea-agents/scripts/rea.mjs'))
  for (const path of ['node.exe', './node.exe', '//server/x', '\\\\?\\C:\\node.exe', 'C:node.exe', 'C:/../node.exe', 'C:/node.exe:stream', 'C:/node.exe\0', 'https://example.org']) {
    assert.equal(localPath(path), false)
  }
  const missing = await inspectInstallation({}, {})
  assert.equal(missing.runtime,null)
  assert.match(missing.components[0].action, /官方 REA setup/)
  assert.ok(missing.components.every(c => !('command' in c)))
  for (const entry of ['node', './rea.cmd', 'C:/bad/../rea.cmd', 'C:/file.exe:other', '//host/share/rea.cmd']) {
    assert.equal((await inspectInstallation({ entry }, {})).error, 'path')
  }
})

test('按实际文件权限而非权限名称判断，拒绝未知模式、远端、旧对象和卸载窗口', () => {
  const agent = { id: 'one', ctx: { fiber: { state: 2, uid: 1 } }, session: { id: 'one', header: { cwd: 'C:/synthetic' } } }
  let mode = 'danger-full-access'
  const services = { workingDirectory: { host: () => undefined, get: s => s.header.cwd }, permissionPresets: { current: () => 'enhanced' },
    sandboxPolicy: { resolve: () => ({ mode, workspaceRoot: 'C:/synthetic' }) } }
  const ctx = { agents: { get: () => agent }, get: name => services[name] }
  const enhanced = workspace(ctx, agent)
  assert.equal(enhanced.mode, mode)
  mode = 'workspace-write'
  assert.equal(workspace(ctx, agent), undefined)
  services.sandbox = { confine() {} }
  assert.equal(workspace(ctx, agent).mode, mode)
  assert.equal(samePolicy(enhanced, workspace(ctx, agent)), false)
  mode = 'read-only'; assert.equal(workspace(ctx, agent).mode, mode)
  mode = 'unknown'; assert.equal(workspace(ctx, agent), undefined)
  mode = 'danger-full-access'
  services.workingDirectory.host = () => ({ id: 'remote' })
  assert.equal(workspace(ctx, agent), undefined)
  services.workingDirectory.host = () => undefined
  services.workingDirectory.get = () => 'C:/different'
  services.sandboxPolicy.resolve = () => ({ mode, workspaceRoot: 'C:/different' })
  assert.equal(workspace(ctx, agent), undefined)
  services.workingDirectory.get = s => s.header.cwd
  services.sandboxPolicy.resolve = () => ({ mode, workspaceRoot: 'C:/synthetic', additionalWritableRoots: ['C:/other'] })
  assert.deepEqual(workspace(ctx, agent), enhanced)
  assert.equal(workspace(ctx, { ...agent }), undefined)
  assert.equal(workspace({}, agent), undefined)
  agent.ctx.fiber.uid = null
  assert.equal(workspace(ctx, agent), undefined)
})

test('受限进程必须使用真实封装，缺失、失败、空封装或改参均不裸跑', async () => {
  const fixed = ['external', 'cli', 'mcp'], rt = { argv: fixed }
  const policy = { mode: 'workspace-write', workspaceRoot: 'C:/synthetic', sessionId: 'one' }
  const run = sandbox => commandFor({ get: () => sandbox }, rt, policy)
  for (const sandbox of [undefined, { confine() { throw Error('unavailable') } },
    { confine: () => ({ argv: fixed, enforcement: 'full' }) },
    { confine: () => ({ argv: ['wrapper', ...fixed, 'other'], enforcement: 'full' }) },
    { confine: () => ({ argv: ['wrapper', ...fixed], enforcement: 'unknown' }) }]) await assert.rejects(run(sandbox), /sandbox/)
  const wrapped = ['runner', '--mode', 'workspace-write', '--', ...fixed]
  assert.deepEqual(await run({ describe: () => ({ runner: 'windows-acl' }), confine(argv, actual) {
    assert.deepEqual(argv, fixed); assert.deepEqual(actual, policy); return { argv: wrapped, enforcement: 'partial' }
  } }), wrapped)
  assert.deepEqual(await commandFor({}, rt, { mode: 'danger-full-access' }), fixed)
})

test('新接口明确不可见时不再向旧接口要定义', () => {
  const old = { get: () => 'old' }
  assert.equal(registration({ registrations: old }, 'demo', {}), 'old')
  assert.equal(registration({ getRegistration: () => undefined, registrations: old }, 'demo', {}), undefined)
})

test('Client 重连只读取设置与诊断：优先冒号键，旧宿主按能力取点号键', async () => {
  let client
  const window = { __ModuleLoader__: { load: pkg => {
    assert.equal(pkg.id, packageName)
    client = pkg.factory(() => ({}))
  } } }
  runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  for (const modern of [true, false]) {
    const calls = [], keys = []
    let reset
    const remote = {
      getHealth() { calls.push('health'); return { ok: true, value: { manual: false, active: 0, sources: [], backend: 'blocked',
        components: [], endpoint: '', selection: '', requiresReload: false } } },
      getSettings() {
        calls.push('settings')
        return { ok: true, value: { revision: 'a', writable: false, config: {
          presetEnabled: false, dispatchEnabled: false, allowedSourcePresets: [],
          ops: { enabled: false, shell: false, discovery: false }, rea: { entry: '' },
        } } }
      },
    }
    client.apply({
      slots: { inject() {} }, effect: fn => fn(), on(name, fn) { if (name === 'connection/reset') reset = fn },
      get(key) {
        if (key === 'locale') return { register() {}, bind() {} }
        if (key === 'remote') return { $mount: ({ package: owner, descriptors }) => {
          assert.equal(owner, packageName)
          assert.deepEqual(Array.from(descriptors, d => d.method).sort(), ['getHealth', 'getSettings', 'installComponent', 'probeRuntime', 'saveSettings'])
          for (const d of descriptors) {
            assert.equal(d.namespace, 'localReaMode')
            assert.equal(d.id, `${packageName}#localReaMode/${d.method}`)
          }
          calls.push('mount')
        } }
        keys.push(key)
        if (key === (modern ? 'remote:localReaMode' : 'remote.localReaMode')) return remote
      },
    })
    assert.deepEqual(calls, [])
    reset(); await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(calls, ['mount', 'settings', 'health'])
    assert.equal(keys.includes('remote.localReaMode'), !modern)
    assert.equal(keys[0], 'remote:localReaMode')
  }
})

test('任一可见性遮罩拒绝或缺少可见性视图时均不放行', () => {
  assert.equal(admitted({ tools: {} }, {}, 'subagent_rea'), false)
  const ctx = { tools: { layers: { chainLayers: () => [{ admits: () => true }, { admits: k => k !== 'subagent_rea' }] } } }
  assert.equal(admitted(ctx, {}, 'subagent_rea'), false)
  assert.equal(admitted(ctx, {}, 'subagent'), true)
})
