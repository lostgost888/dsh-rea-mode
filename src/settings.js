import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { ID } from '../presets/rea.js'
import { sources } from './policy.js'
import { inspectInstallation } from './discovery.js'
import { startInstall } from './installer.js'
import { components } from './locations.js'
import { mainRow, opsProblem, opsRow } from './ops.js'
import { cleanupFailure, closedOk, confirmedExit, privateHost } from './rea-session.js'

const pkg = '@lostgost/dsh-rea-mode', namespace = 'localReaMode'
const messages = {
  legacy: 'OPS 已为 rea 配置其他绑定，不能重复接管。', conflict: '检测到多条 OPS 声明。',
  duplicate: '已有同名预设，本插件未接管。', disabled: '已撤销 OPS 增强；请重新加载插件使用原生 PTC。',
  absent: 'OPS 已移除；请重新加载插件使用原生 PTC。', unknown: '无法确认 OPS 主行的归属。',
  inactive: 'OPS 主行未能激活。主行就绪后请重新加载 REA 插件。', dependency: '请核对宿主依赖及安装状态。',
  replaced: 'OPS 主行已重新加载，旧绑定失效。请结束旧会话并重新加载 REA 插件。',
  opsLoad: '无法安全加载 OPS。请检查依赖和访问权限，未切换到原生后端。',
  policy: '上次会话未能核实工作区、权限策略或运行环境，已拒绝启动。',
  revoked: '会话的工作区、权限或绑定已变化，旧连接已停用。请核对当前权限和入口。',
  sandbox: '上次会话无法启动受限进程，未改用完整权限。',
  closing: '正在等待上一个私有连接确认退出。', unconfigured: '未发现可连接的本机 REA。',
  path: '入口不存在、已变化或路径无效。原位更新后请重新加载插件。', version: '外部 REA 与其运行器或工具接口不兼容。',
  ambiguous: '请在设置中指定唯一的 REA 启动器。', identity: '外部安装身份未通过核验。', changed: '外部安装发生变更，请重新加载。',
  connection: '私有连接未就绪，请重新检测。', disconnected: '私有连接已中断，原有状态不能恢复。',
  cleanup: '收尾异常。请先检查本地运行时，暂勿重新启动。',
  unregistered: 'MCP 连接未注册，无退出回执，已保留临时目录。',
  unconfirmed: 'MCP 退出未确认，已保留临时目录。',
  transport: 'MCP 连接清理报错。', owner: '私有 MCP 宿主释放失败。',
  listener: '状态监听撤销失败。', guard: '工具守卫撤销失败。', detach: '会话清理钩子撤销失败。',
  directory: '私有临时目录清理未完成，请先检查文件占用。',
  dispose: 'MCP 实例释放失败，暂不接收新任务。',
  ownership: '存在非本会话的 REA 工具或目录不完整。', ptc: '原生 PTC 或当步 SDK 不符合要求。',
  diagnose: 'OPS 会话诊断未通过。请确认旧连接退出，核对 OPS 后重新加载 REA 插件。', mcp: '私有会话初始化失败。请核对本机入口和权限后重新加载插件。',
}
const mainNames = { active: '已启用', disabled: '已关闭', absent: '未安装或未挂载', unknown: '未确认', inactive: '未激活', conflict: '重复', legacy: '已有其他绑定' }
const opsNames = {
  off: '已关闭联动', missing: '未找到已安装的 OPS', unmounted: '可定位 OPS，但主行未挂载',
  disabled: 'OPS 主行已停用', inactive: 'OPS 主行未激活', unresolved: 'OPS 模块或依赖解析失败',
  revoked: 'OPS 已停用或移除，旧绑定失效。确认退出后请重新加载 REA 插件。',
  api: 'OPS 导出或接口不符合要求', reload: 'OPS 主行已变化，重新加载 REA 插件后可重试联动',
  assembled: '已装配，尚无当前会话验证', verified: '当前 REA 会话已验证', resolved: '预设未绑定',
}
const limits = { 'ops-ptc': '紧凑目录未准入',
  chat: '未准入工程派工', minimal: '保留救援环境', [ID]: '目标预设不重复派工' }
const revision = raw => createHash('sha256').update(JSON.stringify(raw ?? {})).digest('hex')
function reject(reason) { throw new RemoteError('local-rea-mode/denied', reason) }
function owner(ctx) {
  if (ctx.invocation?.peer?.principal?.kind !== 'owner') reject('仅当前宿主所有者可管理 REA。')
}
function exact(obj, keys) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || Object.keys(obj).length !== keys.length ||
      !keys.every(k => Object.hasOwn(obj, k))) reject('设置参数不符合本版契约。')
}
function validate(input, method) {
  if (method === 'installComponent') {
    exact(input, ['id','revision','confirm'])
    if (!components.includes(input.id) || typeof input.revision !== 'string' || input.confirm !== true) reject('未确认安装或组件不受支持。')
    return input
  }
  const save = method === 'saveSettings'
  exact(input, save ? ['revision', 'config'] : [])
  if (!save) return input
  const c = input.config
  exact(c, ['presetEnabled', 'dispatchEnabled', 'allowedSourcePresets', 'ops', 'rea'])
  exact(c.ops, ['enabled', 'shell', 'discovery'])
  exact(c.rea, ['entry'])
  const allowed = c.allowedSourcePresets
  if (typeof input.revision !== 'string' || ![c.presetEnabled, c.dispatchEnabled, ...Object.values(c.ops)].every(v => typeof v === 'boolean') ||
      !Array.isArray(allowed) || new Set(allowed).size !== allowed.length || !allowed.every(v => typeof v === 'string' && /^[a-z0-9-]{1,80}$/.test(v)) ||
      !Object.values(c.rea).every(v => typeof v === 'string' && v.length <= 1024)) reject('设置类型或来源不正确。')
  return input
}
const codec = (name, parse) => ({ mode: 'strict', typeSymbol: `${pkg}#${name}`, create: () => ({ parse }) })
const invocations = ['getSettings', 'saveSettings', 'getHealth', 'probeRuntime','installComponent'].map(method => ({
  id: `${pkg}#${namespace}/${method}`, service: namespace, namespace, method, invocation: { kind: 'direct' },
  parameters: [{ name: 'input', wire: 'input', source: 'json', codec: codec(`${method}Input`, v => validate(v, method)) }],
  result: codec('Result', v => v),
}))

function probeBlock(ctx, state, binding) {
  if (state.installTask) return '安装期间不能启动连接检测。'
  if (!state.live || state.cancelProbe || state.problem === 'cleanup' || [...state.sessions.values()].some(r => r.stopped)) return '尚在检测或上次关闭未确认。'
  if (!binding || !state.bindingOk()) return '预设或入口不可用，请先核对启动条件。'
  if (typeof ctx.get('sandbox')?.confine !== 'function') return '缺少宿主只读沙箱，不能启动连接检测。'
  return ''
}

function integrationStatus(ctx, state, main, fault, binding, verified) {
  if (fault) return state.ops && ['absent', 'disabled', 'inactive'].includes(fault) ? 'revoked' : fault
  if (!state.opsStatus) return state.problem ?? 'unchecked'
  if (state.ops) {
    if (state.faults.has('diagnose')) return 'diagnose'
    if (!binding) return 'resolved'
    return verified ? 'verified' : 'assembled'
  }
  if (!state.config.ops.enabled) return 'off'
  if (main === 'disabled' || main === 'inactive') return main
  if (state.opsOwner !== opsRow(ctx)?.fiber || ['disabled', 'inactive'].includes(state.opsStatus)) return 'reload'
  return state.opsStatus
}

async function health(ctx, state, interactive) {
  const rows = await ctx.agentPresets.list(), cfg = state.config
  const scan = await state.scan()
  const binding = await state.audit()
  const main = mainRow(ctx), opsFault = opsProblem(ctx, state, main)
  const reaLoaded = state.runtime?.unchanged() === true
  const requiresReload = !state.installTask && cfg.presetEnabled && !!((state.runtime && (!reaLoaded || !state.bindingOk() ||
    !isDeepStrictEqual(state.runtime.argv, scan.runtime?.argv) || !isDeepStrictEqual(state.runtime.engineEnv, scan.runtime?.engineEnv))) ||
    (!state.runtime && scan.runtime))
  const closing = [...state.sessions.values()].some(r => r.stopped)
  const fault = state.problem ?? opsFault ?? (closing ? 'closing' : binding && !reaLoaded ? 'path' : null)
  const manual = !!(binding && !fault && !requiresReload && state.bindingOk())
  const liveChecks = manual ? [...state.sessions].filter(([a, r]) => r.verified && state.isReady(a)).map(([, r]) => r.verified) : []
  const stale = !liveChecks.includes(state.last)
  const opsStatus = integrationStatus(ctx, state, main, opsFault, binding, liveChecks.some(check => check.ops === true))
  const module = (state.ops ? `${state.ops.version} 可解析 · ` : '') + (opsNames[opsStatus] ?? messages[opsStatus] ?? '未检测')
  const installBlock = !interactive ? '安装仅限交互式所有者设置页。' : !ctx.get('configEditor') ? '当前配置只读。' :
    state.problem === 'cleanup' ? '上次关闭未确认，请先检查私有进程。' : state.cancelProbe ? '连接检测尚未结束。' : ''
  const issues = [...state.faults.keys(), ...state.cleanupErrors.keys()]
  const reason = !cfg.presetEnabled ? '预设已关闭。' :
    issues.length ? issues.map(key => messages[key] ?? messages.dependency).join(' ') :
    messages[fault] ?? messages[state.last?.block] ?? (!manual ? '组合未就绪，请核对依赖并重启插件。' :
      ['unresolved', 'api'].includes(opsStatus) ? `${module}。本次仅装配原生 PTC，请核对 OPS 后重新加载 REA 插件。` :
      'REA 按会话文件策略运行，受限会话需能启动宿主沙箱。')
  return {
    manual, binding, main: mainNames[main], module, opsStatus, opsVersion: state.ops?.version ?? null,
    backend: !manual ? 'blocked' : state.ops ? 'ops' : 'native',
    installer: state.installer ?? null, installBlock,
    components: scan.components.map(c => ({...c, enabled: !!(c.enabled && !installBlock)})),
    endpoint: scan.endpoint, selection: scan.selection, requiresReload,
    entryIssue: scan.error && scan.components[0].detail !== scan.selection ? scan.components[0].detail : '',
    reason: scan.runtime?.engineProblem ? `${reason} 部分可选组件未接入，请检查对应状态。` : reason,
    reaLoaded, reaVersion: scan.components[0].version,
    active: state.sessions.size, verified: state.last ?? null, stale,
    probe: state.probe ?? null, probeBlock: probeBlock(ctx, state, binding),
    sources: rows.map(({ id, name, broken }) => {
      const selectable = !broken && sources.includes(id)
      const active = manual && cfg.dispatchEnabled && cfg.allowedSourcePresets.includes(id) ? state.dispatch.count(id) : 0
      const reason = broken ? '预设故障' : !selectable ? limits[id] ?? '未验证的来源' :
        !cfg.dispatchEnabled ? '派发已关闭' : !cfg.allowedSourcePresets.includes(id) ? '未选择' :
          !manual ? '目标未就绪' : active ? (id === 'ptc' ? 'SDK 内调用' : '原生入口') :
            state.dispatch.unavailable.get(id) ?? '等待有派发权限且已启用委派工具的根会话'
      return { id, name: name || id, selectable, active, reason }
    }),
  }
}

export function mountSettings(ctx, state) {
  const entry = ctx.fiber.entry
  state.verifyCandidate = async (runtime, signal) => {
    if (typeof ctx.get('sandbox')?.confine !== 'function' || !runtime?.unchanged()) throw Error('verify')
    const temp = await privateHost(ctx, runtime, undefined, signal, state)
    let safe = false
    try {
      const result = await temp.host.probe(temp.config, { timeoutMs: 15000, maxPages: 8, maxToolNames: 512, signal })
      safe = confirmedExit(state,result)
      if (!closedOk(result) || !result.ok || result.truncated || !result.toolNames.includes('binary_session') || !runtime.unchanged()) throw Error('verify')
    } finally {
      if (!safe) cleanupFailure(state,'unconfirmed')
      await temp.close(safe)
    }
  }
  ctx.inject(['settings'], child => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  ctx.inject(['typert'], async child => {
    class Settings extends TypertRemoteService {
      constructor(scope) { super(scope, namespace) }
      getSettings() {
        owner(this.ctx)
        return { revision: revision(entry?.options.config), writable: !!(entry && ctx.get('configEditor')), config: structuredClone(state.config) }
      }
      getHealth() { owner(this.ctx); return health(ctx, state, this.ctx.invocation.peer.interactions === 'answer') }
      installComponent(input) {
        owner(this.ctx)
        validate(input, 'installComponent')
        if (this.ctx.invocation.peer.interactions !== 'answer' || !entry || !ctx.get('configEditor') || !state.live ||
            this.ctx.invocation.signal.aborted || revision(entry.options.config) !== input.revision) reject('请在本机可写的设置页刷新并重新确认。')
        try { return startInstall(state, input.id) } catch { reject('请检查入口、关闭活动 REA 会话并等待上次操作完成。') }
      }
      async saveSettings(input) {
        owner(this.ctx)
        const editor = ctx.get('configEditor')
        if (!entry || !editor || !state.live || state.installTask) reject('安装中或当前配置只读。')
        const next = input.config, old = state.config
        if (next.allowedSourcePresets.some(id => !sources.includes(id) && !old.allowedSourcePresets.includes(id))) reject('该来源尚未准入。')
        const pathsChanged = !isDeepStrictEqual(next.rea, old.rea)
        if (pathsChanged && next.rea.entry) {
          const scan = await inspectInstallation(next.rea)
          if (scan.error) reject(scan.components[0].detail)
        }
        const rebuild = pathsChanged || !isDeepStrictEqual(next.ops, old.ops) || next.presetEnabled !== old.presetEnabled
        try {
          await editor.edit(entry, raw => {
            if (!state.live || state.installTask || revision(raw) !== input.revision) reject('设置已变化，请刷新后重试。')
            if (rebuild && state.problem === 'cleanup') reject(messages.cleanup)
            if (rebuild && (state.sessions.size || state.cancelProbe)) reject('请先关闭活动 REA 会话或等待检测结束。')
            const result = { ...raw, dispatchEnabled: next.dispatchEnabled, allowedSourcePresets: next.allowedSourcePresets }
            if (rebuild) Object.assign(result, { presetEnabled: next.presetEnabled, ops: { ...next.ops } })
            if (pathsChanged) result.rea = { entry: next.rea.entry }
            return result
          })
        } catch (e) {
          if (e instanceof RemoteError) throw e
          reject('无法写入；请检查配置是否被更高层覆盖或已被其他窗口修改。')
        }
        if (state.live) await state.dispatch.refresh()
        return { saved: true }
      }
      async probeRuntime() {
        owner(this.ctx)
        const block = probeBlock(ctx, state, await state.audit())
        if (block) reject(block)
        const controller = state.cancelProbe = new AbortController()
        const prior = new Map(state.faults)
        let instance, count = 0, ok = false, safe = true
        try {
          instance = await privateHost(ctx, state.runtime, undefined, controller.signal, state)
          if (state.problem === 'cleanup' || !state.bindingOk() || controller.signal.aborted) return state.probe = { ok, count, time: Date.now() }
          safe = false
          const result = await instance.host.probe(instance.config, { timeoutMs: 15000, maxPages: 8, maxToolNames: 512,
            signal: AbortSignal.any([controller.signal, this.ctx.invocation.signal]) })
          safe = confirmedExit(state, result)
          if (closedOk(result) && result.ok && !result.truncated && result.toolNames.includes('binary_session') && state.runtime.unchanged()) {
            count = result.toolNames.length
            ok = true
          }
        } catch (error) {
          if (!safe) cleanupFailure(state, 'unconfirmed', error)
        } finally {
          try { await instance?.close(safe) } catch (error) { cleanupFailure(state, 'owner', error) }
          state.cancelProbe = null
        }
        // 探测只证明连接和关闭。不能替其他会话清除归属、PTC、OPS 等故障，
        // 一次管理页探测失败也不应撤销所有正常会话的派发。
        if (state.problem === 'cleanup') ok = false
        if (ok) for (const key of ['connection', 'disconnected']) {
          if (prior.has(key) && prior.get(key) === state.faults.get(key)) state.faults.delete(key)
        }
        state.schedule()
        return state.probe = { ok, count, time: Date.now() }
      }
    }
    await child.plugin(Settings).await()
    child.typert.register({ package: pkg, face: 'host', schemas: [], model: { services: [], events: [], objects: [] }, invocations })
  })
}
