import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'

// Only the plugin's mounting and guard boundary is simulated here. The isolated
// host suite exercises actual route resolution and creation of a child.
const mocks = new Map([
  ['@deepseek-ai/dsh-tool-subagent', 'export const name = "tool-subagent"'],
  ['@deepseek-ai/dsh-subagent', 'export const delegationDepthOf = a => a.depth'],
  ['@deepseek-ai/dsh-scope', 'export const scopeOf = c => c, scopeParentOf = c => c.parent, scopeTarget = (_,a) => a'],
])
const hook = registerHooks({ resolve(name, context, next) {
  return mocks.has(name) ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mocks.get(name))}` } : next(name, context)
} })
const { dispatch } = await import('../src/dispatch.js')
hook.deregister()

function fixture(id) {
  const defs = new Map(['subagent', 'send_message', 'list_agents'].map(name => [name, { name }]))
  const pre = new Map(), calls = [], hints = []
  const cwd = 'C:/fixture'
  const agent = { id: 'root', depth: 0, session: { id: 'root', header: { cwd } } }
  const policy = { mode: 'read-only', workspaceRoot: cwd }
  const services = { sandboxPolicy: { resolve: () => policy }, sandbox: { confine() {} },
    workingDirectory: { host() {}, get: () => cwd }, approval: {}, subagents: { getProvider: p => p === 'spawn' },
    systemPrompt: { getContextOrder() { return 0 }, context(h) { hints.push(h); return () => hints.pop() } } }
  let guard, config, originalRefusal
  const ctx = {
    agents: { get: () => agent }, agentPresets: { composedPreset: () => id },
    get(k) { if (k === 'subagentModelSelection') throw Error('插件不得读取模型策略'); return services[k] },
    systemPrompt: services.systemPrompt, logger: { warn() {} },
    waterfall: async (_, event, exec, next) => { calls.push([event, exec]); return originalRefusal ?? next() },
    tools: { layers: { chainLayers: () => [{ admits: () => true }] },
      getRegistration: n => defs.get(n), get: n => defs.get(n),
      getAll: () => id === 'ptc' ? [{ name: 'run_code' }] : [...defs.values()],
      checkGuards(exec) { calls.push(['guard', exec]); return originalRefusal?.reason },
      guard(fn) { guard = fn; return () => { guard = null } } },
  }
  agent.ctx = { fiber: { uid: 1, state: 2 }, parent: {}, get: ctx.get, tools: ctx.tools,
    on(event, fn) { pre.set(event, fn); return () => pre.delete(event) }, effect(fn) { return fn() },
    plugin(plugin, options) {
      assert.equal(plugin.name, 'tool-subagent'); config = options
      defs.set(options.toolName, { name: options.toolName })
      return { async await() {}, dispose: () => defs.delete(options.toolName) }
    } }
  const state = { live: true, audited: true, bindingOk: () => true, config: { dispatchEnabled: true, allowedSourcePresets: [id] } }
  const entry = dispatch(ctx, state)
  return { agent, entry, defs, state, policy, calls, hints, get config() { return config },
    refuse(decision) { originalRefusal = decision },
    async check(args) {
      const exec = { agent, arguments: args, token: {}, name: 'subagent_rea', definition: defs.get('subagent_rea') }
      const gate = await pre.get('tools/pre-execute')(exec, async () => ({ kind: 'allow' }))
      return gate.kind === 'allow' ? guard(exec) : gate.reason
    } }
}

const task = { description: '检查', prompt: '合成输入' }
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
      assert.deepEqual(f.calls.map(([stage]) => stage), ['tools/pre-execute', 'guard'])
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
