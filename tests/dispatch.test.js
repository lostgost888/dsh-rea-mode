import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'

// Model the host registration and policy order, but record requests without starting children.
const mocks = new Map([
  ['@deepseek-ai/dsh-tool-subagent', `
    export const name = 'tool-subagent'
    export function apply(ctx, options) {
      ctx.effect(() => ctx.tools.register({
        name: options.toolName ?? 'subagent',
        execute: (args, exec) => ctx.subagents.startActivation({ provider: options.provider,
          agentPreset: options.agentPreset, maxDepth: ctx.subagents.resolveMaxDepth(options.maxDepth),
          parent: exec.agent, label: args.description, prompt: args.prompt }),
      }))
    }
  `],
  ['@deepseek-ai/dsh-subagent', 'export const delegationDepthOf = a => a.depth'],
  ['@deepseek-ai/dsh-scope', `
    export const scopeOf = c => c.scope ?? c, scopeParentOf = c => c.parent, scopeTarget = (_,a) => a
    export function scopeChainOf(key) { const keys = []; for (; key; key = key.parent) keys.push(key); return keys }
  `],
])
const hook = registerHooks({ resolve(name, context, next) {
  return mocks.has(name) ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mocks.get(name))}` } : next(name, context)
} })
const { dispatch } = await import('../src/dispatch.js')
const Subagent = await import('@deepseek-ai/dsh-tool-subagent')
const Installed = await import(`data:text/javascript,${encodeURIComponent(mocks.get('@deepseek-ai/dsh-tool-subagent'))}#installed`)
hook.deregister()

function fixture(id, { maxDepth, globalDepth = 1, plugin = Subagent } = {}) {
  const defs = new Map(['send_message', 'list_agents'].map(name => [name, { name }]))
  const pre = new Map(), calls = [], hints = [], requests = [], attempts = []
  const cwd = 'C:/fixture'
  const agent = { id: 'root', depth: 0, session: { id: 'root', header: { cwd } } }
  const policy = { mode: 'read-only', workspaceRoot: cwd }
  const standing = {}, baseDefs = new Map(), fibers = new Set()
  const provider = { name: 'spawn', continuable: true, capabilities: { depthLimit: true } }
  const subagents = { getProvider: p => p === 'spawn' ? provider : undefined,
    resolveMaxDepth: limit => limit === 'provider-managed' ? undefined : limit ?? globalDepth,
    async startActivation(spec) {
      attempts.push(spec)
      if (spec.maxDepth !== undefined && spec.parent.depth >= spec.maxDepth) throw Error('DEPTH_LIMIT')
      requests.push(spec)
      return { name: 'agent-1' }
    } }
  const services = { sandboxPolicy: { resolve: () => policy }, sandbox: { confine() {} },
    workingDirectory: { host() {}, get: () => cwd }, approval: {}, subagents,
    systemPrompt: { getContextOrder() { return 0 }, context(h) { hints.push(h); return () => hints.pop() } } }
  let guard, config, originalRefusal
  const layer = { tools: baseDefs, admits: () => true }
  const root = { options: { name: 'cordis:include' }, subtree: { async import(name) {
    assert.equal(name, '@deepseek-ai/dsh-tool-subagent')
    return plugin
  } } }
  const ctx = {
    agents: { get: () => agent }, agentPresets: { composedPreset: () => id },
    loader: { resolve: id => id === 'include' ? root : undefined, unwrapExports: mod => mod.default ?? mod },
    registry: { get: mod => mod === plugin ? { callback: plugin.apply, fibers } : undefined },
    get(k) { if (k === 'subagentModelSelection') throw Error('插件不得读取模型策略'); return services[k] },
    systemPrompt: services.systemPrompt, logger: { warn() {} },
    waterfall: async (_, event, exec, next) => { calls.push([event, exec]); return originalRefusal ?? next() },
    tools: { layers: { chainLayers: () => [layer], global: { tools: new Map() }, peek: key => key === standing ? layer : undefined },
      register(tool) { defs.set(tool.name, tool); return () => { if (defs.get(tool.name) === tool) defs.delete(tool.name) } },
      getRegistration: n => defs.get(n), get: n => defs.get(n),
      getAll: () => id === 'ptc' ? [{ name: 'run_code' }] : [...defs.values()],
      checkGuards(exec) { calls.push(['guard', exec]); return originalRefusal?.reason },
      guard(fn) { guard = fn; return () => { guard = null } } },
  }
  function extend(meta) { return { ...this, ...meta } }
  agent.ctx = { fiber: { uid: 1, state: 2 }, parent: standing, get: ctx.get, tools: ctx.tools,
    on(event, fn) { pre.set(event, fn); return () => pre.delete(event) }, effect(fn) { return fn() },
    subagents, extend,
    plugin(plugin, options) {
      assert.equal(plugin.name, 'tool-subagent'); config = options
      const effects = [], fiber = { uid: 3, state: 2, effectiveConfig: options, async await() {},
        dispose: () => effects.reverse().forEach(fn => fn()) }
      const mounted = { ...this, fiber, effect(fn) { const release = fn(); effects.push(release); return release } }
      fiber.ctx = mounted
      plugin.apply(mounted, options)
      return fiber
    } }
  function registerSource(options) {
    const sourceCtx = { get(k) { return k === 'tools' ? this.tools : ctx.get(k) }, subagents, tools: { ...ctx.tools, register(tool) {
      baseDefs.set(tool.name, tool)
      const remove = ctx.tools.register(tool)
      return () => { remove(); if (baseDefs.get(tool.name) === tool) baseDefs.delete(tool.name) }
    } } }
    const effects = [{ label: 'anonymous', children: [{ label: 'tools.register()', children: [] }] }]
    const fiber = { uid: 2, state: 2, effectiveConfig: options, ctx: sourceCtx, runtime: { callback: plugin.apply },
      getEffects: () => effects }
    // `scopeOf(fiber.ctx)` is the same standing key inherited by the agent.
    sourceCtx.scope = standing
    sourceCtx.fiber = fiber
    sourceCtx.effect = fn => fn()
    fibers.add(fiber)
    plugin.apply(sourceCtx, options)
    return fiber
  }
  const original = registerSource({ provider: 'spawn', toolName: 'subagent', maxDepth })
  const state = { live: true, audited: true, bindingOk: () => true, config: { dispatchEnabled: true, allowedSourcePresets: [id] } }
  const entry = dispatch(ctx, state)
  return { agent, entry, defs, state, original, baseDefs, registerSource, policy, calls, hints, attempts, requests, root,
    get config() { return config }, setGlobal(limit) { globalDepth = limit },
    refuse(decision) { originalRefusal = decision },
    async check(args, { name = 'subagent_rea', duringApproval, beforeBody } = {}) {
      const definition = defs.get(name)
      if (!definition) return '未挂载'
      const exec = { agent, arguments: args, token: Symbol(), name, definition }
      const gate = name === 'subagent_rea' ? await pre.get('tools/pre-execute')(exec,
        async () => duringApproval ? { kind: 'ask' } : { kind: 'allow' }) : { kind: 'allow' }
      if (gate.kind === 'ask') await duringApproval()
      else if (gate.kind !== 'allow') return gate.reason
      const denial = guard?.(exec)
      if (denial !== undefined) return denial
      const run = async () => {
        await beforeBody?.()
        if (defs.get(name) !== definition) throw Error('当前定义已替换')
        await definition.execute(args, exec)
      }
      try {
        const review = pre.get('tools/execute')
        if (review) await review(exec, run); else await run()
      } catch (error) { return error.message }
    } }
}

const task = { description: '检查', prompt: '合成输入' }
test('同源码不同模块实例按宿主根树绑定，审批中根树被替换即撤权', async () => {
  assert.notEqual(Installed.apply, Subagent.apply)
  const f = fixture('standard', { plugin: Installed, maxDepth: 1 })
  await f.entry.sync(f.agent)
  assert.equal(f.entry.count('standard'), 1)
  assert.equal(await f.check(task), undefined)
  assert.ok(await f.check(task, { duringApproval() { f.root.subtree = { async import() { return Subagent } } } }))
  await f.entry.sync(f.agent)
  assert.equal(f.entry.count('standard'), 0)
  assert.equal(f.requests.length, 1)
})

test('根树证据缺失、回调不符和零深度分别拒绝，不退回插件副本', async () => {
  for (const change of [f => { delete f.root.subtree }, f => { f.root.subtree.import = async () => Installed },
    f => { f.root.subtree.import = async () => { throw Error('unresolved') } },
    f => { f.original.runtime.callback = Installed.apply }]) {
    const f = fixture('standard')
    change(f)
    await f.entry.sync(f.agent)
    assert.equal(f.entry.count('standard'), 0)
    assert.match(f.entry.unavailable.get('standard'), /无法核实原工具实例/)
  }
  for (const plugin of [Installed, Subagent]) {
    const f = fixture('standard', { plugin, maxDepth: 0 })
    await f.entry.sync(f.agent)
    assert.equal(f.entry.count('standard'), 0)
    assert.match(f.entry.unavailable.get('standard'), /深度上限为 0/)
  }
})

test('根树导入期间撤权或替换树时，不使用晚到的模块', async () => {
  for (const change of [f => { f.state.config.dispatchEnabled = false }, f => { f.root.subtree = { ...f.root.subtree } }]) {
    const f = fixture('standard', { plugin: Installed })
    f.root.subtree.import = async () => { await Promise.resolve(); change(f); return Installed }
    await f.entry.sync(f.agent)
    assert.equal(f.entry.count('standard'), 0)
    assert.equal(f.config, undefined)
  }
})

test('双副本下原挂载重新发布等值有效配置也不能沿用审批或重新认领', async () => {
  const f = fixture('standard', { plugin: Installed, maxDepth: 1 })
  await f.entry.sync(f.agent)
  assert.equal(f.entry.count('standard'), 1)
  assert.ok(await f.check(task, { duringApproval() { f.original.effectiveConfig = { ...f.original.effectiveConfig } } }))
  await f.entry.sync(f.agent)
  assert.equal(f.entry.count('standard'), 0)
  assert.deepEqual(f.attempts, [])
})

test('派发入口与父模型及目录无关，固定目标为 rea，宿主原样接收任务参数', async () => {
  for (const id of ['standard', 'ptc', 'cordis']) {
    const f = fixture(id)
    Object.defineProperty(f.agent, 'model', { get() { throw Error('插件不得查询父模型') } })
    await f.entry.sync(f.agent)
    assert.equal(f.entry.count(id), 1)
    assert.equal(f.config.agentPreset, 'rea'); assert.equal(f.config.provider, 'spawn')
    assert.equal(f.config.modelSelection, true); assert.equal(f.config.agentOptions, undefined)
    assert.equal(f.config.allowedAgentPresets, undefined)
    assert.match(f.hints[0].text({ agent: f.agent }), /subagent_rea/)
    for (const args of [task, { ...task, provider: 'fixture', model: 'x' },
      { ...task, provider: 'another', model: 'y', reasoning_effort: 'custom' }]) {
      const before = structuredClone(args)
      assert.equal(await f.check(args), undefined)
      assert.deepEqual(args, before)
      assert.deepEqual(f.calls.map(([stage]) => stage), ['tools/pre-execute', 'guard', 'tools/pre-execute', 'guard'])
      for (const [stage, exec] of f.calls.splice(0)) {
        assert.equal(exec.name, 'subagent', stage); assert.equal(exec.definition, f.defs.get('subagent'))
        assert.equal(exec.arguments, args)
      }
    }
    await f.entry.close(); assert.equal(f.defs.has('subagent_rea'), false); assert.equal(f.hints.length, 0)
  }
})

test('模型解耦不放宽目标、原工具审核、文件策略或根会话条件', async () => {
  const f = fixture('standard')
  await f.entry.sync(f.agent)
  assert.equal(f.entry.count('standard'), 1)
  assert.ok(await f.check({ ...task, agent_preset: 'other' }))
  f.refuse({ kind: 'ask', reason: 'approval' }); assert.match(await f.check(task), /原委派策略/)
  f.refuse({ kind: 'allow', reason: 'guard refusal' }); assert.equal(await f.check(task), 'guard refusal')
  f.refuse(undefined); f.policy.mode = 'workspace-write'
  assert.match(await f.check(task), /已失效/)
  f.agent.depth = 1; await f.entry.sync(f.agent)
  assert.equal(f.defs.has('subagent_rea'), false)
  f.agent.depth = 0; f.state.config.dispatchEnabled = false; await f.entry.sync(f.agent)
  assert.equal(f.defs.has('subagent_rea'), false)
})

test('原实例 maxDepth 为零时，即使 Host 默认允许也不派发', async () => {
  const f = fixture('standard', { maxDepth: 0, globalDepth: 3 })
  assert.equal(await f.check(task, { name: 'subagent' }), 'DEPTH_LIMIT')
  await f.entry.sync(f.agent)
  const outcome = await f.check(task)
  assert.deepEqual(f.attempts.map(({ maxDepth, agentPreset }) => [maxDepth, agentPreset]), [[0, undefined]])
  assert.equal(outcome, '未挂载')
})

test('省略深度采用 Host 当前设置，原实例显式上限随每次挂载传入', async () => {
  const f = fixture('ptc', { globalDepth: 0 })
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
  f.setGlobal(2)
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), undefined)
  assert.equal(f.requests.at(-1).maxDepth, 2)
  assert.equal(f.requests.at(-1).agentPreset, 'rea')
  f.setGlobal(0)
  assert.ok(await f.check(task))
  assert.equal(f.attempts.length, 1)

  const explicit = fixture('cordis', { maxDepth: 2, globalDepth: 4 })
  await explicit.entry.sync(explicit.agent)
  assert.equal(await explicit.check(task), undefined)
  assert.equal(explicit.requests[0].maxDepth, 2)
})

test('原实例重载后重新绑定新定义，无法核实数值预算时拒绝挂载', async () => {
  const f = fixture('standard', { maxDepth: 2, globalDepth: 4 })
  await f.entry.sync(f.agent)
  f.original.state = 5
  const replacement = f.registerSource({ provider: 'spawn', toolName: 'subagent', maxDepth: 3 })
  assert.ok(await f.check(task))
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), undefined)
  assert.equal(f.requests[0].maxDepth, 3)
  replacement.effectiveConfig.maxDepth = 'provider-managed'
  assert.ok(await f.check(task))
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
  assert.equal(f.attempts.length, 1)
})

test('原实例显式上限不能放宽旧别名的 Host 默认上限', async () => {
  const f = fixture('standard', { maxDepth: 2, globalDepth: 0 })
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
  assert.deepEqual(f.attempts, [])
  f.setGlobal(1)
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), undefined)
  assert.equal(f.requests[0].maxDepth, 1)
  assert.ok(await f.check(task, { duringApproval() { f.setGlobal(0) } }))
  assert.equal(f.attempts.length, 1)
})

test('拒绝与实际注册无关的同名定义、实例缺失及非根调用者', async () => {
  const f = fixture('standard')
  await f.entry.sync(f.agent)
  const original = f.defs.get('subagent')
  f.defs.set('subagent', { ...f.defs.get('subagent') })
  assert.ok(await f.check(task))
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
  f.baseDefs.set('subagent', f.defs.get('subagent'))
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
  f.defs.set('subagent', original); f.baseDefs.set('subagent', original)
  f.original.state = 5
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
  assert.deepEqual(f.requests, [])

  for (const type of ['depth', 'parentSession', 'origin']) {
    const g = fixture('standard')
    if (type === 'depth') g.agent.depth = 1
    else g.agent.session.header[type] = 'parent'
    await g.entry.sync(g.agent)
    assert.equal(await g.check(task), '未挂载')
  }
})

test('等待审批时重新验证撤权、深度热改和同名实例替换', async () => {
  const f = fixture('standard')
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task, { duringApproval() {} }), undefined)
  assert.equal(f.attempts.length, 1)
  for (const change of [
    () => f.refuse({ kind: 'deny', reason: '已撤权' }),
    () => f.setGlobal(0),
    () => { f.original.state = 5; f.registerSource({ provider: 'spawn', toolName: 'subagent', maxDepth: 0 }) },
  ]) {
    const result = await f.check(task, { duringApproval: change })
    assert.ok(result)
    assert.equal(f.attempts.length, 1)
    f.refuse(undefined); f.setGlobal(1)
  }
  await f.entry.sync(f.agent)
  assert.equal(await f.check(task), '未挂载')
})

test('直接调用定义或冒用其他工具的执行上下文不能跳过别名审批', async () => {
  const f = fixture('standard')
  await f.entry.sync(f.agent)
  const def = f.defs.get('subagent_rea')
  for (const name of ['subagent', 'subagent_rea']) {
    await assert.rejects(def.execute(task, { agent:f.agent, arguments:task, name, definition:def, token:Symbol() }))
  }
  assert.deepEqual(f.attempts, [])
})

test('守卫通过后、执行开始前发生变化仍拒绝派发', async () => {
  for (const change of [
    f => { f.original.effectiveConfig.maxDepth = 0 },
    f => { f.state.config.dispatchEnabled = false },
    f => f.refuse({ kind: 'deny', reason: '已撤权' }),
    f => { f.original.state = 5; f.registerSource({ provider: 'spawn', toolName: 'subagent', maxDepth: 2 }) },
  ]) {
    const f = fixture('standard')
    await f.entry.sync(f.agent)
    assert.ok(await f.check(task, { beforeBody() { change(f) } }))
    assert.deepEqual(f.attempts, [])
  }
})
