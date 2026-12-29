import * as Subagent from '@deepseek-ai/dsh-tool-subagent'
import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import { scopeOf, scopeParentOf, scopeTarget } from '@deepseek-ai/dsh-scope'
import { admitted, invalidDispatchArgs, registration, samePolicy, sources, workspace } from './policy.js'
import { ID } from '../presets/rea.js'

const alias = 'subagent_rea'
// spawn 是 DSH 的委派后端。只固定子预设，不设子模型默认值；路由由宿主在调用时解析。
const config = { provider: 'spawn', agentPreset: ID, toolName: alias, modelSelection: true, modelDiscovery: false }

export function dispatch(ctx, state) {
  const attached = new Map(), unavailable = new Map()
  const failed = new WeakMap()
  const get = (a, name) => registration(ctx.tools, name, a)
  const source = a => ctx.agentPresets.composedPreset(a.ctx)
  const revision = a => scopeParentOf(scopeOf(a.ctx))

  function allowed(a, id) {
    if (!state.live || !state.audited || state.problem || !state.config.dispatchEnabled || !sources.includes(id) ||
        !state.config.allowedSourcePresets.includes(id) || !workspace(ctx, a)) return false
    if (a.session.header.parentSession || a.session.header.origin || delegationDepthOf(a) !== 0) return false
    if (!admitted(ctx, a, alias) || !state.bindingOk() || !ctx.get('subagents')?.getProvider('spawn') || !ctx.get('approval')) return false
    const original = get(a, 'subagent')
    if (!original || !get(a, 'list_agents') || !get(a, 'send_message')) return false
    const root = ctx.tools.getAll(a)
    return id === 'ptc' ? root.length === 1 && root[0].name === 'run_code' : root.includes(original)
  }
  function current(a, record) {
    return !record.closing && attached.get(a) === record && record.scope === revision(a) && record.id === source(a) &&
      samePolicy(record.policy, workspace(ctx, a)) && allowed(a, record.id) && record.original === get(a, 'subagent')
  }
  function guard(a, record, exec) {
    if (exec.name !== alias) return
    try {
      // 审批已在 RC2 公共流水线中结束。每次再读真实身份和当下权限，不缓存准入决定。
      if (exec.agent !== a || !record.checked.has(exec.token) || !record.definition || exec.definition !== record.definition ||
          get(a, alias) !== record.definition || !current(a, record)) return 'REA 派发资格已失效。'
      const reason = invalidDispatchArgs(exec.arguments)
      if (reason) return reason
      // 不能因别名而绕过原 subagent 上按名称或定义施加的单调拒绝。
      return ctx.tools.checkGuards({ ...exec, name: 'subagent', definition: record.original })
    } catch { return '无法核实宿主的委派权限。' }
  }
  function originalGate(a, record, exec) {
    return ctx.waterfall(scopeTarget(ctx.tools, a), 'tools/pre-execute',
      { ...exec, name: 'subagent', definition: record.original }, async () => ({ kind: 'allow' }))
  }
  function remove(a, record) {
    if (attached.get(a) !== record) return
    return record.closing ??= Promise.resolve().then(() => record.fiber?.dispose()).finally(() => {
      record.unlisten?.(); record.uncheck?.(); record.unguard?.(); record.unhint?.(); record.unreview?.()
      if (attached.get(a) === record) attached.delete(a)
    })
  }
  async function update(a) {
    const previous = attached.get(a)
    if (previous?.starting) return previous.starting
    const id = source(a)
    if (failed.get(a) === revision(a)) return
    if (previous) {
      if (current(a, previous) && previous.definition === get(a, alias)) return
      await remove(a, previous)
    }
    if (!allowed(a, id) || attached.has(a) || source(a) !== id) return
    if (get(a, alias)) { unavailable.set(id, '存在同名工具，未接管'); return }
    const record = { id, scope: revision(a), policy: workspace(ctx, a), original: get(a, 'subagent'), checked: new WeakMap() }
    attached.set(a, record)
    record.unguard = a.ctx.tools.guard(exec => guard(a, record, exec))
    // 别名和原工具可能命中不同的按名称策略。仅询问原工具的准入决策，不运行工具、
    // 不模拟批准；原工具需要单独批准时直接拒绝，别名本身的审批仍由宿主执行。
    record.uncheck = a.ctx.on('tools/pre-execute', async (exec, next) => {
      if (exec.name !== alias || exec.definition !== record.definition) return next()
      const decision = await originalGate(a, record, exec)
      if (decision.kind !== 'allow') return { kind: 'deny', reason: '原委派策略未直接放行，不能经 REA 别名派发。' }
      const gate = await next()
      record.checked.set(exec.token, gate.kind)
      return gate
    }, { prepend: true })
    record.unreview = a.ctx.on('tools/execute', async (exec, next) => {
      if (exec.name !== alias || exec.definition !== record.definition || record.checked.get(exec.token) !== 'ask') return next()
      const decision = await originalGate(a, record, exec)
      if (decision.kind !== 'allow' || !current(a, record)) throw Error('等待审批时委派策略已变化，请重新核实。')
      return next()
    })
    record.unlisten = a.ctx.effect(() => () => { if (attached.get(a) === record) attached.delete(a) })
    record.fiber = a.ctx.plugin(Subagent, config)
    record.starting = record.fiber.await()
    await record.starting
    record.starting = null
    record.definition = get(a, alias)
    if (!record.definition || !current(a, record) || (id !== 'ptc' && ctx.tools.get(alias, a) !== record.definition)) {
      return remove(a, record)
    }
    unavailable.delete(id)
    record.unhint = a.ctx.get('systemPrompt').context({
      name: 'local-rea-mode:dispatch', order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
      text: ({ agent }) => agent === a && current(a, record) ?
        'subagent_rea 在同一任务树中启动使用 rea 预设的子任务。仅在当前步骤提供该工具时使用，不传预设参数。启动回执不代表任务完成。' : '',
    })
  }
  async function sync(a) {
    try { await update(a) } catch (e) {
      const record = attached.get(a)
      if (record) {
        failed.set(a, record.scope)
        unavailable.set(record.id, `宿主未能挂载派发入口（${e.name}）`)
        await remove(a, record).catch(() => {})
      }
      ctx.logger.warn('未挂载 REA 派发入口，原工具不受影响。')
    }
  }
  return {
    sync, unavailable,
    count(id) { return [...attached.values()].filter(r => r.id === id && r.definition).length },
    async refresh() {
      for (const a of ctx.agents.list()) if (state.live && state.known.has(a)) await sync(a)
    },
    close: () => Promise.allSettled([...attached].map(([a, r]) => remove(a, r))),
  }
}
