import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'

// 仅替换测试进程的宿主边界。没有真实进程、临时目录、用户路径或 RPC。
const mocks = new Map([
  ['@deepseek-ai/dsh-tool-registry-ptc', `export class PtcToolRegistry {
    constructor(ctx,options){this.ctx=ctx;this.options=options}
    mountRoot(){ this.ctx.root=this; return this.include(this.ctx.source) }
    declaredBy(step){ return step.declarations[0]===this.ctx.entry }
    bindings(a){ return this.source.getAll(a) }
    include(registry){ this.source=registry }
  }`],
  ['@deepseek-ai/dsh-mcp-client', 'export class McpClientHost {}'],
  ['@deepseek-ai/dsh-scope', 'export const scopeOf = c => c, scopeParentOf = c => c.parent'],
  ['@deepseek-ai/dsh-typert-protocol', `export class RemoteError extends Error {}
    export class TypertRemoteService { constructor(ctx) { this.ctx = ctx } }`],
  ['node:os', 'export const tmpdir = () => "synthetic"'],
  ['node:fs/promises', `export const realpath = async p => p, mkdtemp = async p => p + (++globalThis.serial),
    rm = async p => globalThis.remove(p)`],
])
const hook = registerHooks({ resolve(name, context, next) {
  if (mocks.has(name) && (name.startsWith('@') || context.parentURL.endsWith('/rea-session.js'))) {
    return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mocks.get(name))}` }
  }
  return next(name, context)
} })
const { apply, generations } = await import('../src/rea-session.js')
const { mountSettings } = await import('../src/settings.js')
const { apply: mountPtc } = await import('../presets/ptc.js')
hook.deregister()

test('PTC 绑定层按作用域过滤后加的桌面定义，不改其他工具的身份和来源', () => {
  const agent={}
  const defs=[{name:'mcp__rea__binary_session'},{name:'ops_status'}]
  const ctx={effect(){},source:{get:(n,a)=>a===agent?defs.find(d=>d.name===n):undefined,getAll:a=>a===agent?defs:[]}}
  mountPtc(ctx,{})
  const source=ctx.root.source
  defs.push({name:'cua_run_code'},{name:'mcp__windows__Click'})
  assert.deepEqual(source.getAll(agent),defs.slice(0,2))
  assert.equal(source.get('ops_status',agent),defs[1])
  assert.equal(source.get('ops_status',{}),undefined)
  for(const d of defs.slice(2)) assert.equal(source.get(d.name,agent),undefined)
  assert.equal(ctx.source.getAll(agent).length,4)
})

function fixture(options = {}) {
  const calls = [], agents = new Map(), definitions = new Map()
  globalThis.serial = 0
  globalThis.remove = path => { calls.push(['rm', path]); options.remove?.() }
  const state = {
    live: true, sessions: new Map(), known: new WeakSet(), faults: new Map(), cleanupErrors: new Map(),
    fail(key) { this.faults.set(key, Symbol()) },
    get problem() { return this.faults.has('cleanup') ? 'cleanup' : this.faults.keys().next().value },
    audit: async () => true, bindingOk: () => true, schedule() {},
    config: { presetEnabled: true, ops: { enabled: true }, rea: { entry: '' } },
    ops: options.native ? null : { version: 'synthetic', diagnose: options.diagnose ?? (async () => ({ preset: 'rea', state: 'ready', issues: [] })) },
    runtime: { version: 'synthetic', unchanged: () => true, outside: () => true, argv: ['external', 'cli', 'mcp'] },
    async scan() { return { runtime: this.runtime, components: [{version: 'synthetic'}], endpoint: 'external', selection: 'fixture' } },
  }
  const sandbox = { confine(argv, policy) {
    calls.push(['confine', policy.mode]); return { argv: ['sandbox', ...argv], enforcement: 'full' }
  } }
  const services = { workingDirectory: { host() {}, get: s => s.header.cwd }, sandbox,
    sandboxPolicy: { resolve: ({ session }) => ({ mode: 'read-only', workspaceRoot: session.header.cwd }) } }
  const get = name => services[name]
  const isolate = agent => () => ({
    plugin: () => ({ await() {}, dispose() { calls.push(['owner']); options.owner?.() } }),
    get: () => ({ validate: config => config,
      mount(config) {
        calls.push(['mount', config.env.TEMP])
        const definition = { name: 'mcp__rea__binary_session', parameters: { type: 'object', required: options.required } }
        definitions.set(agent, [definition])
        const handle = { current: () => ({ state: 'connected', toolCount: 1 }), registers: d => d === definition,
          onChange(fn) { agent.disconnect = () => fn({ state: 'closed' }) } }
        return { ready: options.ready ? options.ready() : Promise.resolve(handle), async dispose() {
          calls.push(['dispose']); definitions.delete(agent)
          return options.dispose ? options.dispose() : { closeConfirmed: true }
        } }
      },
      async probe() {
        calls.push(['probe'])
        return options.probe ? options.probe(state) : { closeConfirmed: true, ok: true, toolNames: ['binary_session'] }
      },
    }),
  })
  let rpc
  const ops = (options.native ? ['read','pwsh'] : ['ops_status','ops_inspect_local_file','read','pwsh']).map(name => ({ name }))
  const source = { getAll: a => [...ops, ...(definitions.get(a) ?? [])], get: (name,a) => source.getAll(a).find(d => d.name === name) }
  const layer = { admits: () => true, candidates: a => new Map(source.getAll(a).map(d => [d.name,d])) }
  const shadow = new Map()
  const ctx = { fiber: {}, get, isolate: isolate(), effect() {}, on() {},
    source, entry: { name: 'run_code' },
    loader: { entries: () => options.native ? [] : [{ id: 'include:dsh-ops', options: { name: 'dsh-ops' }, fiber: { state: 2 } }] },
    agentPresets: { list: () => [] }, agents: { get: id => agents.get(id), list: () => agents.values() },
    tools: { guard(fn) { state.checkExecution = fn }, restrict({deny}) { state.hidden = deny }, getRegistration: source.get,
      layers: { global: { candidates: () => shadow }, chainLayers: () => [layer] },
      getAll: () => [options.badPtc ? { name: 'run_code' } : ctx.entry] },
    systemPrompt: { assemble: () => ({ sections: [{ name: 'tools:ptc-only', text: 'ptc' }, { name: 'tools:sdk',
      text: options.sdk ?? '  ops_status:  ops_inspect_local_file:  read:  pwsh:  mcp__rea__binary_session:' }] }) },
    inject(names, fn) {
      if (names.includes('typert')) void fn({ typert: { register() {} }, plugin(Settings) {
        rpc = new Settings({ invocation: { peer: { principal: { kind: 'owner' } }, signal: new AbortController().signal } })
        return { await() {} }
      } })
    },
  }
  if (!options.noRoot) mountPtc(ctx, {})
  generations.set('test', state); apply(ctx, { generation: 'test' }); generations.delete('test')
  mountSettings(ctx, state)
  function agent(id) {
    const a = { id, session: { id, header: { cwd: `C:/synthetic/${id}` } } }
    a.ctx = { get, parent: ctx, fiber: { uid: id, state: 2 }, tools: { guard(fn) { a.guard = fn } },
      isolate: isolate(a), effect(fn) { a.stop = fn() } }
    agents.set(id, a); state.known.add(a)
    return a
  }
  return { state, calls, rpc, agent, definitions, shadow, ctx, services }
}

test('原生 PTC 独立工作，跳过 OPS 诊断，权限与私有连接不降级', async () => {
  const {state,agent,rpc}=fixture({native:true,sdk:'tools.read() tools.pwsh() tools.mcp__rea__binary_session()'})
  const a=agent('a'); await state.startSession(a)
  const h=await rpc.getHealth()
  assert.equal(h.backend,'native'); assert.equal(h.verified.ops,null)
  assert.ok(h.verified.ptc && h.verified.ownership && h.verified.connection)
  assert.ok(state.checkExecution({agent:a,name:'cua'}))
  await a.stop()
})

test('逐工具签名可用；同名假根、丢失绑定、SDK 缺项及空调用契约变化均拒绝', async () => {
  const sdk = 'tools.ops_status() tools.ops_inspect_local_file() tools.read() tools.pwsh() tools.mcp__rea__binary_session()'
  for (const opts of [{ sdk }, { badPtc: true }, { noRoot: true }, { missing: true },
    { sdk: sdk.replace('binary_session', 'binary_session_extra') }, { required: ['path'] }]) {
    const { state, agent, ctx } = fixture(opts)
    if (opts.missing) ctx.root.bindings = () => []
    const a = agent('a')
    if (opts.sdk === sdk) { await state.startSession(a); await a.stop(); continue }
    await assert.rejects(state.startSession(a))
    if (opts.noRoot) { assert.equal(state.sessions.size, 0); continue }
    assert.equal(state.problem, opts.required ? 'ownership' : 'ptc')
    assert.equal(state.sessions.size, 0)
  }
})

test('底层同名被遮蔽或层视图消失时，撤回在线会话，不自动重连', async () => {
  for (const hidden of [true,false]) {
    const { state, agent, shadow, ctx, calls } = fixture()
    const a = agent('a'); await state.startSession(a)
    if (hidden) shadow.set('mcp__rea__binary_session', {name:'mcp__rea__binary_session'})
    else delete ctx.tools.layers.global
    await state.syncSessions(); await state.syncSessions()
    assert.equal(state.problem, 'ownership'); assert.equal(state.sessions.size, 0)
    assert.equal(calls.filter(([k]) => k === 'mount').length, 1)
  }
})

test('父级权限或预设、当前工作目录变化后旧连接不再生效', async () => {
  for (const change of ['parent','preset','cwd']) {
    const { state, agent, services, calls } = fixture()
    const p = agent('p'), a = agent('a')
    p.ctx.parent = { preset: 'standard' }
    a.session.header = { parentSession: p.id, cwd: p.session.header.cwd }
    await state.startSession(a)
    if (change === 'parent') services.sandboxPolicy.resolve = ({session}) => ({mode:session === p.session ? 'workspace-write':'read-only',workspaceRoot:session.header.cwd})
    if (change === 'preset') p.ctx.parent = {}
    if (change === 'cwd') services.workingDirectory.get = () => 'C:/other'
    state.checkPermission(change === 'cwd' ? a.session : p.session)
    assert.ok(state.checkExecution({agent:a,name:'run_code'}))
    await state.closeSessions(); await state.syncSessions()
    assert.equal(state.sessions.size, 0); assert.equal(calls.filter(([k]) => k === 'mount').length,1)
  }
})

test('双会话独立只读封装，跨会话工具拒绝；重叠关闭只清自己的目录，最近记录按身份过期', async () => {
  const { state, agent, calls, rpc, definitions } = fixture()
  const a = agent('a'), b = agent('b')
  await state.startSession(a); await state.startSession(b)
  const [first, second] = calls.filter(([name]) => name === 'mount').map(([, dir]) => dir)
  assert.notEqual(first, second)
  assert.deepEqual(calls.filter(([k]) => k === 'confine'), [['confine', 'read-only'], ['confine', 'read-only']])
  const definition = definitions.get(a)[0]
  assert.ok(b.guard({ agent: b, name: definition.name, definition }))
  assert.equal((await rpc.getHealth()).stale, false)
  await Promise.all([b.stop(), state.syncSessions()])
  assert.equal((await rpc.getHealth()).stale, true)
  assert.equal(state.sessions.size, 1)
  assert.deepEqual(calls.slice(4), [['dispose'], ['owner'], ['rm', second]])
  await a.stop(); assert.deepEqual(calls.at(-1), ['rm', first]); assert.ok(!state.problem)
})

test('会话结束时同步发起唯一一次实例关闭，不落后于宿主级联释放', async () => {
  let unloading=false
  const {state,agent,calls}=fixture({dispose:()=>({closeConfirmed:!unloading})})
  const a=agent('a'); await state.startSession(a)
  const closing=a.stop()
  unloading=true
  await closing
  assert.equal(state.problem,undefined)
  assert.equal(calls.filter(([key])=>key==='dispose').length,1)
  assert.equal(calls.at(-1)[0],'rm')
})

test('显式释放先撤注册、后返回退出确认时按断线处理；探针通过也不复用旧会话', async () => {
  const closed = Promise.withResolvers()
  const { state, agent, rpc, calls } = fixture({ dispose: () => closed.promise })
  const a = agent('a'); await state.startSession(a)
  const r = state.sessions.get(a), pending = r.instance.dispose(), sync = state.syncSessions()
  assert.equal(state.problem, 'disconnected'); await assert.rejects(rpc.probeRuntime())
  closed.resolve({ closeConfirmed: true })
  await Promise.all([pending, sync, r.closing]); assert.equal((await rpc.probeRuntime()).ok, true)
  await state.syncSessions(); assert.equal(state.sessions.size, 0)
  assert.equal(calls.filter(([k]) => k === 'dispose').length, 1)
  assert.equal(state.problem, undefined)
})

test('初始化中取消立即撤回，晚到的 ready 不得使旧连接复活', async () => {
  const entered = Promise.withResolvers(), ready = Promise.withResolvers()
  const { state, agent, calls } = fixture({ ready: () => { entered.resolve(); return ready.promise } })
  const a = agent('a'), ctrl = new AbortController()
  const launch = state.startSession(a, ctrl.signal)
  await entered.promise; ctrl.abort(); ready.resolve({})
  await assert.rejects(launch); await state.syncSessions()
  assert.equal(calls.filter(([k]) => k === 'mount').length, 1)
  assert.equal(calls.filter(([k]) => k === 'dispose').length, 1)
  assert.equal(state.sessions.size, 0); assert.equal(state.last.ptc, null)
})

test('只在 REA 预设拒绝桌面工具，包括授权后追加的 Windows MCP 工具', async () => {
  const {state,agent}=fixture()
  const a=agent('a'); await state.startSession(a)
  assert.ok(state.hidden.includes('cua_run_code'))
  for (const name of ['cua','cua_run_code','mcp__windows__Click','mcp__windows__Screenshot']) {
    assert.ok(state.checkExecution({agent:a,name}))
  }
  assert.equal(state.checkExecution({agent:a,name:'run_code'}),undefined)
  assert.equal(state.checkExecution({agent:a,name:'mcp__rea__binary_session'}),undefined)
  await a.stop()
})

test('实例和 owner 同时拒绝：保留两层原始错误，目录不删，探针和新会话均拒绝', async () => {
  const one = Error('private-a'), two = Error('private-b')
  const { state, agent, calls, rpc } = fixture({ dispose: async () => { throw one }, owner() { throw two } })
  const a = agent('a'); await state.startSession(a); await a.stop()
  assert.equal(state.cleanupErrors.get('dispose'), one); assert.equal(state.cleanupErrors.get('owner'), two)
  assert.deepEqual(calls.map(([k]) => k), ['confine', 'mount', 'dispose', 'owner'])
  await assert.rejects(rpc.probeRuntime()); await assert.rejects(state.startSession(agent('b')))
  const health = await rpc.getHealth()
  assert.match(health.reason, /实例释放失败.*退出未确认.*宿主释放失败/)
  assert.doesNotMatch(JSON.stringify(health), /private-/)
})

test('未注册无回执不等同正常关闭，也区别于已连接后缺少确认', async () => {
  for (const registered of [false, true]) {
    const { state, agent, calls } = fixture({ ready: registered ? null : () => Promise.reject(Error('connection')), dispose() {} })
    const a = agent('a')
    if (registered) { await state.startSession(a); await a.stop() } else await assert.rejects(state.startSession(a))
    assert.deepEqual([...state.cleanupErrors.keys()], [registered ? 'unconfirmed' : 'unregistered'])
    assert.deepEqual(calls.at(-1), ['owner'])
  }
})

test('退出已确认时传输、宿主、目录三层错误均可见', async () => {
  const fail = () => { throw Error('busy') }
  const { state, agent } = fixture({ dispose: () => ({ closeConfirmed: true, cleanupError: 'bad' }), owner: fail, remove: fail })
  const a = agent('a'); await state.startSession(a); await a.stop()
  assert.deepEqual([...state.cleanupErrors.keys()], ['transport', 'owner', 'directory'])
})

test('探针抛错或未确认退出不删目录、不二次启动', async () => {
  for (const probe of [() => { throw Error('timeout') }, () => ({ ok: true, closeConfirmed: false })]) {
    const { rpc, calls } = fixture({ probe })
    assert.equal((await rpc.probeRuntime()).ok, false); await assert.rejects(rpc.probeRuntime())
    assert.deepEqual(calls.map(([key]) => key), ['confine', 'probe', 'owner'])
  }
})

test('实际会话 PTC/OPS 分阶段记录，成功探针不改会话、归属或权限故障', async () => {
  for (const badPtc of [true, false]) {
    const { state, agent, rpc } = fixture({ badPtc, diagnose: async () => { throw Error('failure') } })
    await assert.rejects(state.startSession(agent('a')))
    state.fail('ownership'); state.fail('path'); state.fail('disconnected')
    assert.equal((await rpc.probeRuntime()).ok, true)
    const health = await rpc.getHealth()
    assert.match(health.module, /可解析/); assert.equal(health.manual, false)
    assert.equal(health.verified.connection, true); assert.equal(health.verified.ptc, !badPtc)
    assert.equal(health.verified.ops, badPtc ? null : false)
    assert.deepEqual([...state.faults.keys()], [badPtc ? 'ptc' : 'diagnose', 'ownership', 'path'])
  }
})

test('后续会话在连接前发现归属冲突，不沿用之前成功记录', async () => {
  const {state,agent,definitions,rpc}=fixture()
  const a=agent('a'), b=agent('b')
  await state.startSession(a)
  assert.equal((await rpc.getHealth()).verified.ownership,true)
  definitions.set(b,definitions.get(a))
  await assert.rejects(state.startSession(b),/名称冲突/)
  const {verified,stale}=await rpc.getHealth()
  assert.equal(stale,true)
  assert.deepEqual([verified.connection,verified.ownership,verified.ptc,verified.ops],[null,false,null,null])
  await a.stop()
})

test('连接仍在但注册归属改变，停止会话且连接探针不能解锁', async () => {
  const { state, agent, definitions, rpc } = fixture()
  const a = agent('a'); await state.startSession(a)
  definitions.set(a, [{ ...definitions.get(a)[0] }]); await state.syncSessions()
  assert.equal(state.sessions.size, 0); assert.equal((await rpc.probeRuntime()).ok, true)
  assert.equal(state.problem, 'ownership')
})

test('断线后仅清除探测前已存在且未复发的连接故障', async () => {
  const { state, agent, rpc } = fixture({ probe(s) { s.fail('connection'); return { ok: true, closeConfirmed: true, toolNames: ['binary_session'] } } })
  const a = agent('a'); await state.startSession(a); a.disconnect(); await state.closeSessions()
  state.fail('connection'); await rpc.probeRuntime()
  assert.deepEqual([...state.faults.keys()], ['connection'])
  state.fail('inactive'); assert.match((await rpc.getHealth()).reason, /主行就绪后请重新加载/)
})
