import { randomUUID } from 'node:crypto'
import { definition, ID } from './presets/rea.js'
import { selectOps, mainRow } from './src/ops.js'
import { generations } from './src/rea-session.js'
import { sources } from './src/policy.js'
import { inspectInstallation } from './src/discovery.js'
import { dispatch } from './src/dispatch.js'
import { mountSettings } from './src/settings.js'
import z from '@deepseek-ai/schemastery'

export const Config = z.object({
  presetEnabled: z.boolean().default(true),
  dispatchEnabled: z.boolean().default(true).volatile(),
  allowedSourcePresets: z.array(z.string()).default(sources).volatile(),
  ops: z.object({ enabled: z.boolean().default(true), shell: z.boolean().default(true),
    discovery: z.boolean().default(true) }),
  rea: z.object({ entry: z.string().default('') }),
})

export const inject = ['agentPresets', 'loader', 'agents', 'tools', 'systemPrompt']
export async function apply(ctx, config) {
  const { enabled, shell, discovery } = config.ops
  const ops = { enabled, shell, discovery }
  const rea = { entry: config.rea.entry }
  const old = ctx.fiber.entry?.options.config?.rea
  const previous = !rea.entry && old?.nodePath && old?.scriptPath ? old : undefined
  let scanning
  const generation = randomUUID()
  const state = {
    live: true, sessions: new Map(), known: new WeakSet(), discovery: { ...rea, previous },
    faults: new Map(), cleanupErrors: new Map(),
    scan() {
      return scanning ??= inspectInstallation(state.discovery).finally(() => { scanning = undefined })
    },
    get problem() { return state.faults.has('cleanup') ? 'cleanup' : state.faults.keys().next().value },
    get config() {
      return { presetEnabled: config.presetEnabled, ops, rea,
        dispatchEnabled: config.dispatchEnabled.get(), allowedSourcePresets: config.allowedSourcePresets.get() }
    },
    fail(reason) {
      state.faults.set(reason, Symbol(reason))
      // 资格先同步失效，入口独立撤回，不等待子进程关闭和临时文件清理。
      void state.dispatch.close()
      ctx.logger.warn(`REA 暂停：${reason}`)
      schedule()
    },
    bindingOk(initializing = false) {
      const row = mainRow(ctx)
      return !!(state.live && (initializing || !state.installTask) && state.runtime?.unchanged() && !['conflict', 'legacy', 'unknown'].includes(row) &&
        (!state.ops || (row === 'active' && state.opsOwner === opsRow()?.fiber)))
    },
    async audit() {
      if (!state.live || !release || !state.scope) return state.audited = false
      const target = await ctx.agentPresets.resolve(ID).catch(() => null)
      state.audited = state.live && !!target && !target.broken && !ctx.agentPresets.inspectCompositions()
        .some(c => c.id === ID && c.leakedServices.length)
      return state.audited
    },
    schedule,
  }
  state.dispatch = dispatch(ctx, state)
  const opsRow = () => [...ctx.loader.entries()].find(e => e.id === 'include:dsh-ops' && e.options.name === 'dsh-ops')
  let release, scheduled = false
  function schedule() {
    if (!state.live || scheduled || !release) return
    scheduled = true
    setImmediate(async () => {
      scheduled = false
      if (!state.live) return
      try {
        await state.audit()
        await state.syncSessions?.()
      } catch { if (state.live) ctx.logger.warn('REA 需要重新检测。') }
      if (state.live) await state.dispatch.refresh()
    })
  }
  ctx.effect(() => async () => {
    state.live = false
    state.cancelProbe?.abort()
    state.cancelInstall?.abort()
    generations.delete(generation)
    await state.dispatch.close()
    await state.closeSessions?.()
    await state.installTask
    await release?.()
  })
  state.reconnect = async () => {
    if (!state.live || !config.presetEnabled || state.sessions.size || state.cancelProbe) return
    await scanning
    const scan = await state.scan()
    if (!state.live || scan.error || state.sessions.size || state.cancelProbe) return
    // Only a successful user-initiated installation may replace this snapshot.
    // Never clear authorization, ownership, isolation or shutdown faults here.
    for (const key of ['unconfigured','path','version','identity','ambiguous','changed']) state.faults.delete(key)
    state.last = state.probe = null
    if (release) state.runtime = scan.runtime
    else if (!state.problem) await initialize(scan)
    return !!(release && !state.problem && state.bindingOk(true) && await state.audit())
  }
  mountSettings(ctx, state)
  await initialize()
  async function initialize(fresh) {
    try { await register(fresh) } catch (e) {
      state.fail(e.message.includes('Duplicate agent preset') ? 'duplicate' :
        ['path', 'version', 'unconfigured', 'legacy', 'conflict', 'unknown', 'OPS_API'].includes(e.message) ? e.message : 'dependency')
    }
  }
  async function register(fresh) {
    if (config.presetEnabled === false) return
    const main = opsRow()
    // 仅等待正在激活的 OPS 同级行，不能在这里等待整个 Loader（包含自身）。
    if (ops.enabled && main?.fiber?.state === 1) {
      try { await main.fiber.await() } catch { /* 未挂载的增强不参与原生组合。 */ }
    }
    if (!state.live) return
    state.opsOwner = opsRow()?.fiber
    state.ops = await selectOps(ctx, ops.enabled)
    const scan = fresh ?? await state.scan()
    if (scan.error) return state.fail(scan.error)
    state.runtime = scan.runtime
    if (!state.live) return
    if (!state.bindingOk(true)) return state.fail(mainRow(ctx))
    if ([...ctx.loader.entries()].some(row => row.options.name === '@deepseek-ai/dsh-agent-preset' && row.options.config?.id === ID && !row.disabled)) {
      return state.fail('duplicate')
    }
    generations.set(generation, state)
    release = await ctx.agentPresets.register(definition(state.ops ? ops : null, generation))
    if (!state.live) return release()
    // 串行 created 必须排在组合内 OPS 的发布监听器之后，不能在前面等它。
    ctx.on('agent/created', async ({ agent, signal }) => {
      state.known.add(agent)
      if (!state.audited) await state.audit().catch(() => false)
      await state.startSession?.(agent, signal)
      await state.dispatch.sync(agent)
    })
    for (const agent of ctx.agents.list()) state.known.add(agent)
    ctx.on('tools/change', schedule)
    ctx.on('agent-preset/selected', schedule)
    ctx.on('agent/disposed', schedule)
    ctx.on('settings/document-updated', schedule)
    ctx.on('agent/status', schedule)
    ctx.on('session/event', (session, event) => {
      if (['sandbox/mode', 'workspace-root/change', 'environment/change'].includes(event.type)) state.checkPermission?.(session)
      if (/^(sandbox|approval|permission|workspace-root|environment)\//.test(event.type)) schedule()
    })
    schedule()
  }
}
