import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import * as Scope from '@deepseek-ai/dsh-scope'
import { admitted, invalidDispatchArgs, registration, samePolicy, sources, workspace } from './policy.js'
import { ID } from '../presets/rea.js'

const alias = 'subagent_rea'
const { scopeChainOf, scopeOf, scopeParentOf, scopeTarget } = Scope
// spawn 是 DSH 的委派后端。只固定子预设，不设子模型默认值；路由由宿主在调用时解析。
const config = { provider: 'spawn', agentPreset: ID, toolName: alias, modelSelection: true, modelDiscovery: false }
const originalService = Symbol.for('cordis.original')
const unwrap = service => service?.[originalService] ?? service

export function dispatch(ctx, state) {
  const attached = new Map(), unavailable = new Map()
  const failed = new WeakMap()
  const witnessed = new WeakMap()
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
  // 使用 DSH 启动时建立的根 Include：配置树的裸包路由可能与插件自己的依赖不同。
  // 不从工作区、预设行或嵌套 Include 推测导入基址。
  function rootTree() {
    try {
      const root = ctx.loader.resolve('include')
      if (root.options.name === 'cordis:include' && !root.disabled) return root.subtree
    } catch { /* Loader 移除入口后 resolve 会抛错。 */ }
  }
  async function loadSource() {
    try {
      const tree = rootTree()
      if (!tree) return
      const module = await tree.import('@deepseek-ai/dsh-tool-subagent')
      const plugin = ctx.loader.unwrapExports(module)
      if (typeof plugin?.apply === 'function' && rootTree() === tree) return { tree, plugin }
    } catch { /* 无法证明宿主来源时，只停用别名。 */ }
  }
  function depthPolicy(a, original, binding) {
    if (!binding || binding.tree !== rootTree()) return
    const Subagent = binding.plugin
    const runtime = ctx.registry?.get(Subagent)
    const layers = ctx.tools.layers
    const subagents = unwrap(a.ctx.get('subagents'))
    const provider = subagents?.getProvider(config.provider)
    if (!original || typeof Subagent.apply !== 'function' || runtime?.callback !== Subagent.apply || !layers?.peek || !layers.global ||
        typeof scopeChainOf !== 'function' || !provider?.capabilities?.depthLimit || provider.continuable !== true ||
        typeof subagents.resolveMaxDepth !== 'function') return
    // 官方 apply 的活动挂载在所属 Tools 层独占此名称；这里只接受该层的直接条目，
    // 且必须与实际可见定义是同一对象。预设行名、工具名和同名 include 都不能作为来源证据。
    const scopes = [...scopeChainOf(scopeOf(a.ctx)), undefined]
    let match
    for (const fiber of runtime.fibers ?? []) {
      if (fiber.runtime?.callback !== Subagent.apply || fiber.state !== 2 || fiber.uid == null) continue
      const settings = fiber.effectiveConfig
      const key = scopeOf(fiber.ctx)
      if (settings?.provider !== config.provider || (settings.toolName ?? 'subagent') !== 'subagent' ||
          !scopes.includes(key) || fiber.ctx.get('tools')?.layers !== layers ||
          unwrap(fiber.ctx.get('subagents')) !== subagents) continue
      const layer = key === undefined ? layers.global : layers.peek(key)
      if (layer?.tools?.get('subagent') !== original) continue
      const mounts = fiber.getEffects?.().filter(effect => effect.children.some(child => child.label === 'tools.register()'))
      if (mounts?.length !== 1) continue
      if (match) return
      match = { fiber, settings, mount: mounts[0] }
    }
    if (!match) return
    const configured = match.settings.maxDepth
    // 原挂载未重建时，不能因同层条目被替换或有效配置对象被另行发布而改认来源。
    const old = witnessed.get(match.mount)
    if (old && (old.original !== original || old.settings !== match.settings || old.configured !== configured)) return
    if (!old) witnessed.set(match.mount, { original, settings: match.settings, configured })
    // 同时保留原工具和旧别名各自的上限；provider-managed 没有可证明的数值预算。
    const originalDepth = subagents.resolveMaxDepth(configured)
    const hostDepth = configured === undefined ? originalDepth : subagents.resolveMaxDepth()
    if (!Number.isSafeInteger(originalDepth) || !Number.isSafeInteger(hostDepth)) return
    const maxDepth = Math.min(originalDepth, hostDepth)
    if (maxDepth < 0) return
    return { ...match, configured, maxDepth, subagents, provider }
  }
  function current(a, record) {
    if (record.closing || attached.get(a) !== record || record.scope !== revision(a) || record.id !== source(a) ||
        !samePolicy(record.policy, workspace(ctx, a)) || !allowed(a, record.id) || record.original !== get(a, 'subagent')) return false
    const depth = depthPolicy(a, record.original, record.binding)
    const fiber = record.fiber
    return !!depth && depth.maxDepth > delegationDepthOf(a) && fiber?.state === 2 && fiber.effectiveConfig?.maxDepth === depth.maxDepth &&
      unwrap(fiber.ctx.get('subagents')) === depth.subagents && depth.fiber === record.depth.fiber &&
      depth.mount === record.depth.mount && depth.settings === record.depth.settings &&
      depth.configured === record.depth.configured && depth.maxDepth === record.depth.maxDepth &&
      depth.subagents === record.depth.subagents && depth.provider === record.depth.provider
  }
  function guard(a, record, exec) {
    try {
      // 审批已在 RC2 公共流水线中结束。每次再读真实身份和当下权限，不缓存准入决定。
      if (exec.name !== alias || exec.agent !== a || !record.checked.has(exec.token) || !record.definition || exec.definition !== record.definition ||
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
      record.unlisten?.(); record.uncheck?.(); record.unguard?.(); record.unhint?.()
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
    const binding = await loadSource()
    if (attached.has(a) || source(a) !== id || !allowed(a, id) || get(a, alias)) return
    const original = get(a, 'subagent')
    const depth = depthPolicy(a, original, binding)
    if (!depth) { unavailable.set(id, '无法核实原工具实例或有效深度'); return }
    if (depth.maxDepth <= delegationDepthOf(a)) { unavailable.set(id, '委派深度上限为 0，禁止派发'); return }
    const Subagent = binding.plugin
    const record = { id, scope: revision(a), policy: workspace(ctx, a), original, binding, depth, checked: new WeakSet() }
    attached.set(a, record)
    record.unguard = a.ctx.tools.guard(exec => exec.name === alias ? guard(a, record, exec) : undefined)
    // 别名和原工具可能命中不同的按名称策略。仅询问原工具的准入决策，不运行工具、
    // 不模拟批准；原工具需要单独批准时直接拒绝，别名本身的审批仍由宿主执行。
    record.uncheck = a.ctx.on('tools/pre-execute', async (exec, next) => {
      if (exec.name !== alias || exec.definition !== record.definition) return next()
      const decision = await originalGate(a, record, exec)
      if (decision.kind !== 'allow') return { kind: 'deny', reason: '原委派策略未直接放行，不能经 REA 别名派发。' }
      const gate = await next()
      if (gate.kind === 'allow' || gate.kind === 'ask') record.checked.add(exec.token)
      return gate
    }, { prepend: true })
    record.unlisten = a.ctx.effect(() => () => { if (attached.get(a) === record) attached.delete(a) })
    // 只封装自己的注册：公共守卫之后仍可能有异步执行包装器，最终复查必须贴近官方工具体。
    record.fiber = a.ctx.plugin({ ...Subagent, apply(owner, settings) {
      const tools = owner.tools
      Subagent.apply(owner.extend({ tools: { register(definition) {
        if (definition.name !== alias) throw Error('宿主返回了意外的派发入口')
        const registered = { ...definition, async execute(args, exec) {
          if (exec.name !== alias || args !== exec.arguments || !record.checked.has(exec.token)) throw Error('缺少有效的 REA 派发审批上下文。')
          const decision = await originalGate(a, record, exec)
          const denied = guard(a, record, exec)
          if (decision.kind !== 'allow' || denied !== undefined || !record.checked.delete(exec.token)) throw Error('委派资格已变化，请重新核实。')
          return definition.execute(args, exec)
        } }
        record.definition = registered
        return tools.register(registered)
      } } }), settings)
    } }, { ...config, maxDepth: depth.maxDepth })
    record.starting = record.fiber.await()
    await record.starting
    record.starting = null
    if (!record.definition || get(a, alias) !== record.definition || !current(a, record) ||
        (id !== 'ptc' && ctx.tools.get(alias, a) !== record.definition)) {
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
