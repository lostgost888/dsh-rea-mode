import { resolve } from 'node:path'

export function localPath(path) {
  return typeof path === 'string' && /^[a-z]:[\\/][^:\x00-\x1f"<>|?*]+$/i.test(path) &&
    !path.split(/[\\/]/).some(s => /[ .]$/.test(s))
}

// 只取会话的常驻文件策略，不根据权限预设名称推断，也不带入临时批准参数。
export function workspace(ctx, agent) {
  try {
    if (!agent || ctx.agents.get(agent.id) !== agent || agent.ctx.fiber.uid == null || agent.ctx.fiber.state !== 2) return
    const { session } = agent
    const directory = ctx.get('workingDirectory')
    if (!directory || directory.host(session) !== undefined) return
    const policy = ctx.get('sandboxPolicy')?.resolve({ session })
    if (!['danger-full-access', 'workspace-write', 'read-only'].includes(policy?.mode)) return
    if (policy.mode !== 'danger-full-access' && typeof ctx.get('sandbox')?.confine !== 'function') return
    const cwd = directory.get(session)
    // 环境资源列表不是授权。本地实际目录、初始边界和常驻文件策略必须一致。
    if (!localPath(cwd) || !localPath(session.header.cwd) || !localPath(policy.workspaceRoot) ||
        resolve(cwd) !== resolve(session.header.cwd) || resolve(cwd) !== resolve(policy.workspaceRoot)) return
    return { mode: policy.mode, workspaceRoot: resolve(cwd), sessionId: session.id }
  } catch { return undefined }
}

export function samePolicy(a, b) {
  return !!a && !!b && a.mode === b.mode && a.workspaceRoot === b.workspaceRoot
}

export async function commandFor(ctx, runtime, policy, signal) {
  const target = [...runtime.argv]
  if (policy.mode === 'danger-full-access') return target
  if (!['read-only', 'workspace-write'].includes(policy.mode)) throw Error('sandbox')
  try {
    const sandbox = ctx.get('sandbox')
    const { argv, enforcement } = await sandbox.confine([...target], policy, signal)
    // RC2 Windows 原生 ACL 档与宿主 Shell 一样报告 partial；不能接受其他未知的部分约束。
    if (enforcement !== 'full' && !(enforcement === 'partial' && (await sandbox.describe(signal))?.runner === 'windows-acl')) throw Error('sandbox')
    if (argv.length <= target.length || !target.every((v, i) => argv[argv.length - target.length + i] === v)) throw Error('sandbox')
    return argv
  } catch { throw Error('sandbox') }
}

export const sources = ['standard', 'ptc', 'cordis']
export const desktopTool = name => /^(?:cua(?:_|$)|computer_use(?:_|$)|mcp__windows__)/.test(name)

export function registration(tools, name, agent) {
  return typeof tools.getRegistration === 'function' ? tools.getRegistration(name, agent) : tools.registrations.get(name, agent)
}

// 工具限制只遮罩继承项，不遮罩本级新注册的工具。额外只读检查同一组
// 已编译规则；宿主若不再提供该视图，按未适配处理，绝不因看不见策略而放行。
export function admitted(ctx, agent, name) {
  return ctx.tools.layers?.chainLayers(agent).every(layer => layer.admits(name)) === true
}

// 仅限制固定预设入口的参数边界。可选路由字段原样交给 DSH 的委派工具校验。
export function invalidDispatchArgs(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(k =>
    !['provider', 'model', 'reasoning_effort', 'name', 'description', 'prompt'].includes(k))) {
    return '目标固定为 rea，不接受预设或其他额外参数。'
  }
  if (['description', 'prompt'].some(k => !Object.hasOwn(args, k) || typeof args[k] !== 'string' || !args[k].trim())) {
    return '请提供任务简述和具体任务内容。'
  }
}
