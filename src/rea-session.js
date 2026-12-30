import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { McpClientHost } from '@deepseek-ai/dsh-mcp-client'
import { scopeOf, scopeParentOf } from '@deepseek-ai/dsh-scope'
import { admitted, commandFor, desktopTool, registration, samePolicy, workspace } from './policy.js'
import { registryFor } from '../presets/ptc.js'
import { ID } from '../presets/rea.js'

export const generations = new Map()
export const inject = ['tools', 'agents', 'agentPresets', 'systemPrompt']
const prefix = 'mcp__rea__'

export async function privateHost(owner, runtime, policy, signal, state) {
  const root = await realpath(tmpdir())
  const temp = await mkdtemp(join(root, 'dsh-rea-'))
  let fiber, closed
  const removeDirectory = async () => {
    // 只清理本次创建的私有临时目录；用户工作区不是临时目录。
    const actual = await realpath(temp).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (!actual) return
    if (dirname(temp) !== root || resolve(actual) !== resolve(temp)) throw Error('cleanup')
    await rm(temp, { recursive: true, force: true, maxRetries: 4 })
  }
  const close = async safe => {
    try { await fiber?.dispose() } catch (error) {
      if (!state) throw error
      cleanupFailure(state, 'owner', error)
    }
    if (safe === true) {
      try { await removeDirectory() } catch (error) {
        if (!state) throw error
        cleanupFailure(state, 'directory', error)
      }
    }
  }
  try {
    const isolated = owner.isolate('mcpClientHost')
    fiber = isolated.plugin(McpClientHost)
    await fiber.await()
    const host = isolated.get('mcpClientHost')
    if (!host || !runtime.unchanged()) throw Error('path')
    // 连接检测没有会话，始终使用临时目录和只读令牌，不扩大工作区权限。
    const effective = policy ?? { mode: 'read-only', workspaceRoot: temp }
    if (!runtime.outside(effective.workspaceRoot)) throw Error('path')
    const [command, ...args] = await commandFor(owner, runtime, effective, signal)
    signal?.throwIfAborted()
    if (!runtime.unchanged()) throw Error('path')
    const config = host.validate({
      serverName: 'rea', transport: 'stdio', command, args,
      cwd: effective.workspaceRoot, toolLoading: 'eager', startupTimeoutMs: 30000, failOnStartupError: false,
      // 带分析后端的冷启动可能超过宿主默认单次调用期限；不扩大启动、关闭或宿主外层预算。
      ...(runtime.engineEnv?.GHIDRA_INSTALL_DIR || runtime.engineEnv?.REA_JADX_MCP_JAR ? { toolCallTimeoutMs: 450000 } : {}),
      // Desktop 大目录退订和 Windows 进程退出可能超过 RC2 默认的 5 秒。
      // 给官方客户端留出收尾时间；超时仍拒绝第二次启动。
      closeTimeoutMs: 30000,
      reconnect: { enabled: false }, expandTemplates: false,
      env: { ...runtime.engineEnv, TEMP: temp, TMP: temp, TMPDIR: temp, HOME: temp, USERPROFILE: temp,
        ...(command === process.execPath && process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        APPDATA: temp, LOCALAPPDATA: temp, XDG_CACHE_HOME: temp, REA_HOME: temp, NODE_OPTIONS: '', NODE_PATH: '' },
    }, ['localReaMode'])
    return { host, config, close: safe => closed ??= close(safe) }
  } catch (e) { await close(true); throw e }
}

// 仅记录阶段到管理页；原始错误留在当前代际，不把路径或远端文本发给客户端。
export function cleanupFailure(state, stage, error) {
  if (!state.cleanupErrors.has(stage)) state.cleanupErrors.set(stage, error)
  state.fail('cleanup')
}

export function closedOk(result) {
  return result?.closeConfirmed === true && result.cleanupError === undefined
}

export function confirmedExit(state, result, unregistered = false) {
  if (result?.cleanupError !== undefined) cleanupFailure(state, 'transport', result.cleanupError)
  if (result?.closeConfirmed === true) return true
  cleanupFailure(state, unregistered ? 'unregistered' : 'unconfirmed')
  return false
}

// 可见注册表会遮蔽远端层的同名项。两条线都只读各层候选，再和可见定义按对象核对；
// 视图缺失、歧义、被遮蔽或限制拒绝都不能当成空目录。
function privateTools(ctx, agent) {
  const { layers } = ctx.tools
  const found = new Map()
  for (const layer of [layers.global, ...layers.chainLayers(agent)]) {
    for (const [name, def] of layer.candidates(agent)) {
      if (!name.startsWith(prefix)) continue
      if (found.has(name) || def.name !== name || !admitted(ctx, agent, name) ||
          registration(ctx.tools, name, agent) !== def) throw Error('ownership')
      found.set(name, def)
    }
  }
  return found
}

function owned(ctx, agent, handle) {
  const tools = privateTools(ctx, agent)
  const params = tools.get(`${prefix}binary_session`)?.parameters
  if (params?.type !== 'object' || (params.required !== undefined &&
      (!Array.isArray(params.required) || params.required.length)) || tools.size !== handle.current().toolCount ||
      ![...tools.values()].every(d => handle.registers(d))) throw Error('ownership')
  return tools
}

function bindings(ctx, agent, state, tools) {
  const root = registryFor(state.scope)
  const declarations = ctx.tools.getAll(agent)
  const toolStep = { agent, declarations, declares: d => declarations.includes(d) }
  if (declarations.length !== 1 || declarations[0].name !== 'run_code' || !root?.declaredBy(toolStep)) throw Error('ptc')
  const required = ['read', 'pwsh']
  if (state.ops) {
    required.push('ops_status', 'ops_inspect_local_file')
    if (state.config.ops.discovery) required.push('ops_load_sdk')
    if (state.config.ops.shell) required.push('ops_bash')
  }
  const bound = new Map()
  for (const def of root.bindings(agent, toolStep)) {
    if (desktopTool(def.name) || bound.has(def.name) || (def.name.startsWith(prefix) && tools.get(def.name) !== def)) throw Error('ptc')
    bound.set(def.name, def)
  }
  for (const [name, def] of tools) if (bound.get(name) !== def) throw Error('ptc')
  for (const name of required) {
    if (!bound.has(name) || bound.get(name) !== registration(ctx.tools, name, agent) || !admitted(ctx, agent, name)) throw Error('ptc')
  }
  return { toolStep, required }
}

async function verify(ctx, agent, handle, state, check) {
  const connection = handle.current()
  if (connection.state !== 'connected' || connection.toolCount < 1) throw Error('connection')
  check.connection = true
  check.ownership = false
  const tools = owned(ctx, agent, handle)
  check.count = tools.size
  check.ownership = true
  check.ptc = false
  const { toolStep, required } = bindings(ctx, agent, state, tools)
  const { sections } = await ctx.systemPrompt.assemble({ agent, scope: agent, toolStep })
  const sdk = sections.find(s => s.name === 'tools:sdk')?.text ?? ''
  // SDK 只作可见性复核，不用排版推断注册或归属。
  const names = new Set(sdk.match(/[\w$-]+/g))
  if (!sections.some(s => s.name === 'tools:ptc-only' && s.text.trim()) ||
      ![...required, ...tools.keys()].every(n => names.has(n) || sdk.includes(JSON.stringify(n)))) throw Error('ptc')
  check.ptc = true
  if (!state.ops) return
  check.ops = false
  const result = await state.ops.diagnose(agent.ctx, agent)
  if (result?.preset !== ID || result.state !== 'ready' || !Array.isArray(result.issues) || result.issues.length) throw Error('diagnose')
  check.ops = true
}

// 这个子插件的所有权是“预设代际”。每个实例另在 Agent 上创建，不在此作用域共享 MCP。
export function apply(ctx, { generation }) {
  const state = generations.get(generation), scope = scopeOf(ctx)
  if (!state || !scope || state.scope) throw Error('REA 代际冲突')
  state.scope = scope
  const records = state.sessions
  const pending = new Map()
  const belongs = a => a && ctx.agents.get(a.id) === a && scopeParentOf(scopeOf(a.ctx)) === scope
  const eligible = (a, r) => state.live && !r.stopped && belongs(a) && state.bindingOk() && samePolicy(workspace(ctx, a), r.policy) &&
    (!r.parent || (samePolicy(workspace(ctx, r.parent), r.policy) && scopeParentOf(scopeOf(r.parent.ctx)) === r.parentScope))
  const ready = a => {
    const r = records.get(a)
    return !!r?.verified && !state.problem && eligible(a, r) && r.handle.current().state === 'connected'
  }
  state.isReady = ready
  // 限制只挂在私有预设；同级直接注册和后续按会话授权仍由执行守卫拦截。
  ctx.tools.restrict({ deny: ['cua', 'cua_run_code', 'computer_use'] })
  // 旧预设代际仍会被存活 Agent 保留；即使 Host 已卸载，也不能重新开始专项工作。
  ctx.tools.guard(({ agent, name }) => {
    if (desktopTool(name)) return 'REA 不提供桌面控制，请切换到明确授权的桌面会话。'
    return ready(agent) ? undefined : 'REA 会话未验证、权限已变更或该预设已退役。'
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => ready(agent) ? next() : { kind: 'reject' })

  function stop(a, r) {
    if (r.closing) return r.closing
    r.stopped = true
    state.known.delete(a)
    // 必须当场开始 dispose，否则上级 Fiber 的级联卸载可能先取得关闭权，
    // 第二次 dispose 此时只能读到尚未完成的 { closeConfirmed: false }。
    const closing = Promise.withResolvers()
    r.closing = closing.promise
    closing.resolve((async () => {
      try { r.unwatch?.() } catch (error) { cleanupFailure(state, 'listener', error) }
      let safe = !r.mountAttempted
      try {
        if (r.instance) {
          const result = await r.instance.dispose()
          safe = confirmedExit(state, result, result === undefined && !r.handle)
        } else if (!safe) cleanupFailure(state, 'unconfirmed')
      } catch (error) {
        cleanupFailure(state, 'dispose', error)
        cleanupFailure(state, 'unconfirmed')
      } finally {
        try { await r.owner?.close(safe) } catch (error) { cleanupFailure(state, 'owner', error) }
      }
    })().finally(() => {
      try { r.guard?.() } catch (error) { cleanupFailure(state, 'guard', error) }
      try { r.detach?.() } catch (error) { cleanupFailure(state, 'detach', error) }
      if (records.get(a) === r) records.delete(a)
    }))
    return r.closing
  }
  function start(a, signal) {
    // tools/change 可能在串行 agent/created 到达本组件之前已开始装配。
    // 创建者必须等待同一个就绪承诺，不能因为 Map 中已有对象而提前返回。
    if (!pending.has(a)) pending.set(a, connect(a, signal).finally(() => pending.delete(a)))
    return pending.get(a)
  }
  async function connect(a, signal) {
    if (!state.live || !belongs(a) || records.has(a)) return
    const check = { version: state.runtime?.version, count: 0, connection: null, ownership: null, ptc: null, ops: null }
    state.last = { ...check, time: Date.now() }
    const policy = workspace(ctx, a)
    if (!policy || !state.bindingOk() || state.problem || !registryFor(scope)) {
      state.last.block = 'policy'
      throw Error('REA：无法核实本机工作区、文件策略或运行环境。')
    }
    if (state.cancelProbe || [...records.values()].some(r => r.stopped)) throw Error('REA：请等待上一个连接确认退出。')
    const parentId = a.session.header.parentSession
    const parent = parentId && ctx.agents.get(parentId)
    if (parentId && !samePolicy(workspace(ctx, parent), policy)) {
      state.last.block = 'policy'
      throw Error('REA：父级权限或工作区不一致。')
    }
    try {
      if (privateTools(ctx, a).size) throw Error('ownership')
    } catch {
      state.last = { ...check, ownership: false, time: Date.now() }
      state.fail('ownership')
      throw Error('REA MCP 名称冲突')
    }
    const r = { policy, parent, parentScope: parent && scopeParentOf(scopeOf(parent.ctx)), stopped: false }
    records.set(a, r)
    const abort = () => { void stop(a, r) }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      r.guard = a.ctx.tools.guard(exec => {
        if (!exec.name.startsWith(prefix)) return
        if (exec.agent !== a || !ready(a) || !r.handle.registers(exec.definition)) return 'REA 私有连接或工具归属已过期。'
        try {
          if (privateTools(ctx, a).get(exec.name) === exec.definition) return
        } catch { /* 遮蔽或不可核实：本次执行直接拒绝，不等异步重检。 */ }
        state.fail('ownership')
        return 'REA 私有连接或工具归属已过期。'
      })
      r.detach = a.ctx.effect(() => () => {
        if (r.stopped) return
        // RC2 先释放 scope，再从 agents 移除；此间的 tools/change 不得重新拉起。
        return stop(a, r)
      })
      const owner = await privateHost(a.ctx, state.runtime, policy, signal, state)
      if (!eligible(a, r) || signal?.aborted || state.problem || state.cancelProbe || [...records.values()].some(other => other.stopped)) {
        await owner.close(true); throw Error('cancelled')
      }
      r.owner = owner
      check.connection = false
      r.mountAttempted = true
      const instance = owner.host.mount(owner.config)
      // 单独释放实例时，宿主可先撤工具、后通知 closed。先标记断开并共享原始
      // 回执，避免把主动退出误判为归属冲突；其他目录异常仍不得由探针解锁。
      let closing
      r.instance = { ready: instance.ready, dispose() {
        if (!closing) {
          const result = Promise.withResolvers()
          closing = result.promise
          if (!r.stopped) { state.fail('disconnected'); void stop(a, r) }
          result.resolve((async () => instance.dispose())())
        }
        return closing
      } }
      r.handle = await r.instance.ready
      if (!eligible(a, r)) throw Error('cancelled')
      r.unwatch = r.handle.onChange(status => {
        if (status.state === 'connected' || r.stopped) return
        state.fail('disconnected')
        void stop(a, r)
      })
      await verify(ctx, a, r.handle, state, check)
      if (!eligible(a, r) || r.handle.current().state !== 'connected') throw Error('cancelled')
      r.verified = state.last = { ...check, time: Date.now() }
    } catch (e) {
      if (e?.message === 'sandbox') {
        if (!r.stopped && state.live) state.last = { ...check, block: 'sandbox', time: Date.now() }
        await stop(a, r)
        throw Error('REA：宿主无法为此工作区准备受限进程，未改用完整权限。')
      }
      if (!r.stopped && state.live && e?.message !== 'cancelled') {
        state.last = { ...check, time: Date.now() }
        state.fail(check.ops === false ? 'diagnose' : check.ptc === false ? 'ptc' : check.ownership === false ? 'ownership' :
          ['connection', 'ownership', 'path'].includes(e?.message) ? e.message : 'mcp')
      }
      await stop(a, r)
      throw Error(`REA 初始化中止：${state.problem || '已取消'}。请查看设置页诊断。`)
    } finally { signal?.removeEventListener('abort', abort) }
  }
  state.startSession = start
  state.checkPermission = session => {
    for (const [a, r] of records) {
      if (r.stopped || (a.session !== session && r.parent?.session !== session)) continue
      if (!eligible(a, r)) {
        if (r.verified && r.verified === state.last) state.last = { ...r.verified, block: 'revoked' }
        void stop(a, r)
      }
    }
  }
  // RC2 会先重绑父作用域再发 tools/change。仅把退役放到微任务，早于调用方
  // 收到切换回执；常规挂载仍由 Host 合并排队，不在注册过程中同步递归。
  ctx.on('tools/change', () => {
    for (const [a, r] of records) if (!r.stopped && !belongs(a)) {
      r.stopped = true
      queueMicrotask(() => { void stop(a, r) })
    }
  })
  state.syncSessions = async () => {
    for (const [a, r] of records) {
      if (!eligible(a, r)) { await stop(a, r); continue }
      if (!r.verified) continue
      // 单独卸载 MCP fiber 时 RC2 先移除状态监听器，再更新 closed；不能只等回调。
      let phase = 'disconnected'
      try {
        if (r.handle.current().state !== 'connected') throw Error(phase)
        phase = 'ownership'
        const tools = owned(ctx, a, r.handle)
        if (tools.size !== r.verified.count) throw Error(phase)
        phase = 'ptc'
        bindings(ctx, a, state, tools)
      } catch {
        state.fail(phase)
        await stop(a, r)
      }
    }
    if (!state.live || state.problem) return
    for (const a of ctx.agents.list()) {
      if (!state.known.has(a) || !belongs(a) || records.has(a)) continue
      const policy = workspace(ctx, a)
      if (!policy) continue
      try { await start(a) } catch { if (state.live) ctx.logger.warn('该 REA 会话未通过当前策略检查。') }
    }
  }
  state.closeSessions = () => Promise.allSettled([...pending.values(), ...[...records].map(([a, r]) => stop(a, r))])
  ctx.effect(() => state.closeSessions)
}
