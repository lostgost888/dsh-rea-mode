import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// 只在 VM 内取得真实客户端的状态模型，不加载视图，也不模拟 React 或 DOM。
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const ok = value => ({ ok: true, value })
const editEntry = config => ({ ...config, rea: { entry: 'C:\\fixture\\rea.exe' } })
function fixture(clock = {}) {
  let client, model, reset, labels, section, onGeneration, connected = true
  const window = { __ModuleLoader__: { load(pkg) { client = pkg.factory(() => ({})) } } }
  runInNewContext(source.replace('const model = createModel(ctx)', '$&; capture(model)'), { window, ...clock, capture: m => { model = m } })
  const host = { revision: 'r1', writable: true, config: {
    presetEnabled: true, dispatchEnabled: false, allowedSourcePresets: ['ptc'],
    ops: { enabled: true, shell: true, discovery: false }, rea: { entry: '' },
  } }
  const health = { active: 0, sources: [], manual: true, selection: '自动', endpoint: 'C:\\fixture\\rea.cmd',
    requiresReload: false, backend: 'native', probeBlock: '', verified: { ops: null }, installer: null, installBlock: '',
    components: ['compatible', 'detected', 'unknown', 'missing', 'incompatible'].map((status, i) => ({
      id: String(i), label: i ? `Engine ${i}` : 'REA', status, version: i ? null : '1.2.3', detail: '',
      action: '使用官方安装程序', enabled: true,
    })) }
  const calls = [], api = {
    getSettings: () => ok(structuredClone(host)), getHealth: () => ok(structuredClone(health)),
    saveSettings(input) { host.config = structuredClone(input.config); host.revision = 'r2'; return ok({ saved: true }) },
    probeRuntime: () => ok({ ok: true, count: 3, time: 123 }),
    installComponent({ id }) {
      health.installer = { id, state: 'running', message: '等待确认', time: 123 }
      return ok({ started: true })
    },
  }
  const service = {}
  const remote = { $mount({ descriptors }) {
    for (const { method, parameters } of descriptors) service[method] = input => {
      parameters[0].codec.create().parse(input)
      calls.push([method, structuredClone(input)])
      return api[method](input)
    }
  } }
  const locale = { register(ns, dict) { labels = dict }, bind: () => key => labels.zh[key] }
  client.apply({
    connection: { generation: { getSnapshot: () => connected ? {} : undefined, subscribe(fn) { onGeneration = fn } } },
    get: key => ({ remote, locale, 'remote:localReaMode': service })[key],
    effect: fn => fn(), on(name, fn) { if (name === 'connection/reset') reset = fn },
    slots: { inject: (_, fn) => fn(), register(options) { section = options } },
  })
  return { model, snapshot: model.getSnapshot, calls, api, host, health, reset, labels, section, service,
    disconnect() { connected = false; onGeneration() } }
}

test('设置页注册双语标签，重连只读取配置与组件，不启动探测', async () => {
  const { reset, calls, snapshot, labels, section } = fixture()
  assert.equal(section.name, 'settings.section')
  assert.equal(section.label(), 'REA 分析模式')
  assert.deepEqual(Object.keys(labels.zh), Object.keys(labels.en))
  assert.deepEqual(calls, [])
  reset(); await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [['getSettings', {}], ['getHealth', {}]])
  const { health, host } = snapshot()
  assert.equal(health.backend, 'native'); assert.equal(host.config.ops.enabled, true)
  assert.equal(health.verified.ops, null)
  for (const item of health.components) assert.ok(labels.zh[item.status] && labels.en[item.status])
})

test('刷新保留后端和独立的 OPS 诊断，双语区分原生回退、装配、会话验证与失效', async () => {
  const { model, health, labels, snapshot, calls } = fixture()
  for (const [backend, states] of Object.entries({native:['off','missing','unmounted','disabled','inactive','api','unresolved','reload'],
    ops:['assembled','verified'], blocked:['resolved','diagnose','replaced','revoked']})) {
    for (const opsStatus of states) {
      Object.assign(health, { backend, opsStatus })
      await model.refresh()
      assert.equal(snapshot().health.opsStatus, opsStatus); assert.equal(snapshot().health.backend, backend)
      for (const lang of ['zh','en']) assert.ok(labels[lang][`ops_${opsStatus}`])
    }
  }
  assert.ok(calls.every(([k]) => k === 'getSettings' || k === 'getHealth'))
})

test('留空自动选择也可以显式探测；忙碌期间不重复启动，失败与真实会话分开', async () => {
  const { model, api, calls, snapshot } = fixture()
  await model.refresh()
  api.probeRuntime = () => ok({ ok: false, count: 0, time: 100 })
  const pending = model.probe()
  assert.equal(snapshot().busy, 'probe')
  model.probe(); model.edit(editEntry)
  await pending
  assert.equal(calls.filter(([key]) => key === 'probeRuntime').length, 1)
  assert.equal(snapshot().lastProbe.ok, false); assert.equal(snapshot().draft, null)
  assert.equal(snapshot().health.verified.ops, null); assert.equal(snapshot().busy, '')
})

test('入口变化、未解析、宿主禁止或有草稿时均不触发探测', async () => {
  const { model, health, calls } = fixture()
  for (const patch of [{ requiresReload: true }, { endpoint: '' }, { probeBlock: '拒绝' }]) {
    const before = { ...health }
    Object.assign(health, patch); await model.refresh(); await model.probe(); Object.assign(health, before)
  }
  await model.refresh(); model.edit(editEntry); await model.probe()
  assert.ok(calls.every(([key]) => key === 'getHealth' || key === 'getSettings'))
})

test('保存仅携带 revision 与新配置，读回后清空草稿，不附带探测', async () => {
  const { model, host, snapshot, calls, service } = fixture()
  await model.refresh()
  const input = { revision: host.revision, config: editEntry(host.config) }
  assert.throws(() => service.saveSettings({ ...input, config: { ...input.config, rea: { entry: '', extra: true } } }))
  model.edit(editEntry); await model.save()
  assert.deepEqual(calls.slice(2), [['saveSettings', input], ['getSettings', {}], ['getHealth', {}]])
  assert.equal(snapshot().saved, true); assert.equal(snapshot().host.revision, 'r2'); assert.equal(snapshot().draft, null)
})

test('断线后阻止保存和探测，重读保留草稿并阻止覆盖新修订', async () => {
  const { model, api, host, snapshot, calls } = fixture()
  await model.refresh(); model.edit(editEntry)
  const read = api.getHealth
  api.getHealth = () => { throw Error('offline') }
  await model.refresh(); await model.save(); await model.probe()
  assert.equal(snapshot().health, null); assert.equal(snapshot().errors[0][1].message, 'offline')
  api.getHealth = read; host.revision = 'new'; await model.refresh(); await model.save()
  assert.ok(snapshot().draft); assert.equal(snapshot().conflict, true)
  assert.ok(calls.every(([key]) => key.startsWith('get')))
})

test('只读和活动会话限制写入，宿主拒写不伪报保存成功', async () => {
  const { model, api, host, health, snapshot, calls } = fixture()
  host.writable = false; await model.refresh(); model.edit(editEntry); assert.equal(snapshot().draft, null)
  host.writable = true; await model.refresh(); model.edit(editEntry)
  health.active = 1; await model.refresh(); await model.save()
  assert.ok(!calls.some(([key]) => key === 'saveSettings'))
  health.active = 0; await model.refresh()
  api.saveSettings = () => ({ ok: false, error: { message: '仅所有者' } })
  await model.save(); assert.equal(snapshot().saved, false); assert.ok(snapshot().draft)
  assert.equal(snapshot().errors[0][1].message, '仅所有者')
})

test('组件响应异常时停用探测；释放后重连不再读写', async () => {
  const { model, health, snapshot, reset, calls } = fixture()
  health.components[0].enabled = 'true'
  await model.refresh(); assert.equal(snapshot().health, null); assert.ok(snapshot().errors[0][1].invalidReply)
  await model.probe(); model.dispose(); reset(); await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls.length, 2)
})

test('官方安装只在当前组件二次确认后提交一次，提交内容严格限定', async () => {
  const { model, snapshot, service, calls } = fixture()
  await model.refresh()
  const item = snapshot().health.components[3]
  const input = { id: item.id, revision: 'r1', confirm: true }
  assert.throws(() => service.installComponent({ ...input, path: 'unexpected' }))
  assert.throws(() => service.installComponent({ ...input, confirm: false }))
  await model.confirmInstall(item)
  model.requestInstall(item); model.cancelInstall(); await model.confirmInstall(item)
  model.requestInstall(item); await model.confirmInstall(snapshot().health.components[0])
  assert.equal(calls.length, 2)
  const pending = model.confirmInstall(item)
  assert.equal(snapshot().busy, 'install')
  model.requestInstall(item); await model.confirmInstall(item); await pending
  assert.deepEqual(calls.slice(2), [['installComponent', input], ['getSettings', {}], ['getHealth', {}]])
  assert.equal(snapshot().health.installer.state, 'running')
  assert.equal(snapshot().pending, null)
})

test('只读、未授权、活动、旧宿主、运行中、草稿、断线和过期确认均不能发起安装', async () => {
  const { model, snapshot, host, health, calls, api } = fixture()
  async function blocked() {
    const item = snapshot().health?.components[0]
    model.requestInstall(item); assert.equal(snapshot().pending, null); await model.confirmInstall(item)
  }
  host.writable = false; await model.refresh(); await blocked(); host.writable = true
  health.components[0].enabled = false; await model.refresh(); await blocked(); health.components[0].enabled = true
  health.active = 1; await model.refresh(); await blocked(); health.active = 0
  health.installBlock = '宿主暂不允许安装'; await model.refresh(); await blocked(); health.installBlock = ''
  delete health.installer; await model.refresh(); assert.ok(snapshot().health); await blocked()
  health.installer = { id: '1', state: 'running', message: '', time: 20 }; await model.refresh(); await blocked(); await model.probe()
  health.installer = null; await model.refresh(); model.edit(editEntry); await blocked(); model.discard()
  const item = snapshot().health.components[0]
  model.requestInstall(item); await model.refresh(); await model.confirmInstall(item)
  api.getSettings = () => ({ ok: false, error: { message: 'denied' } }); await model.refresh(); await blocked()
  assert.ok(calls.every(([key]) => key.startsWith('get')))
})

test('安装请求拒绝、回执异常或断线不自动重试', async () => {
  const { api, model, snapshot, calls } = fixture()
  await model.refresh()
  for (const reply of [() => ({ ok: false, error: { message: 'denied' } }), () => ok({ started: false }), () => { throw Error('offline') }]) {
    api.installComponent = reply
    const item = snapshot().health.components[0]
    model.requestInstall(item); await model.confirmInstall(item)
    assert.equal(snapshot().errors[0][0], 'installError'); assert.equal(snapshot().pending, null)
    await model.confirmInstall(item); await model.refresh()
  }
  assert.equal(calls.filter(([key]) => key === 'installComponent').length, 3)
})

test('宿主连接代次丢失立即撤销安装确认，即使 HTTP 仍能响应也不提交', async () => {
  const { model, snapshot, disconnect, calls } = fixture()
  await model.refresh()
  const item = snapshot().health.components[0]
  model.requestInstall(item); disconnect()
  assert.equal(snapshot().pending, null); assert.equal(snapshot().health, null)
  await model.confirmInstall(item); await model.refresh()
  assert.equal(calls.length, 2); assert.ok(snapshot().errors[0][1].offline)
})

test('任务轮询仅在可见时读取，不重复提交，结束或卸载后停止', async () => {
  const timers = new Set(), view = new EventTarget()
  const { model, snapshot, calls, health } = fixture({
    setInterval(fn, ms) { assert.ok(ms >= 3000 && ms <= 5000); timers.add(fn); return fn },
    clearInterval(fn) { timers.delete(fn) },
  })
  health.installer = { id: '0', state: 'running', time: 1, message: '' }
  await model.refresh()
  const stop = model.watchInstaller(view)
  assert.equal(timers.size, 1)
  view.hidden = true; view.dispatchEvent(new Event('visibilitychange')); assert.equal(timers.size, 0)
  view.hidden = false; view.dispatchEvent(new Event('visibilitychange'))
  health.installer.state = 'completed'
  const [tick] = timers
  tick(); tick(); await new Promise(resolve => setImmediate(resolve))
  assert.equal(snapshot().health.installer.state, 'completed')
  tick(); await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls.map(([key]) => key), ['getSettings', 'getHealth', 'getSettings', 'getHealth'])
  stop(); view.dispatchEvent(new Event('visibilitychange')); assert.equal(timers.size, 0)
})

test('安装启动后的首次读回和后续轮询失败时保留任务，只重读直到恢复', async () => {
  let tick
  const { model, snapshot, calls, health, api } = fixture({
    setInterval(fn) { tick = fn; return fn }, clearInterval() { tick = null },
  })
  await model.refresh()
  const read = api.getHealth, item = snapshot().health.components[3]
  api.getHealth = () => { throw Error('timeout') }
  model.requestInstall(item); await model.confirmInstall(item)
  assert.equal(snapshot().health, null); assert.equal(snapshot().tracking, item.id)
  const stop = model.watchInstaller(new EventTarget())
  const poll = async () => { tick(); await new Promise(resolve => setImmediate(resolve)) }
  api.getHealth = read; await poll(); assert.equal(snapshot().health.installer.state, 'running')
  api.getHealth = () => ({ ok: false, error: { message: 'timeout' } })
  await poll(); await poll()
  assert.equal(snapshot().health, null); assert.equal(snapshot().tracking, item.id)
  model.requestInstall(item); await model.confirmInstall(item)
  health.installer.state = 'failed'; api.getHealth = read; await poll()
  assert.equal(snapshot().health.installer.state, 'failed'); assert.equal(snapshot().tracking, null)
  assert.equal(calls.filter(([method]) => method === 'installComponent').length, 1)
  stop()
})
