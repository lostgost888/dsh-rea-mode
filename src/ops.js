import { createRequire } from 'node:module'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { ID } from '../presets/rea.js'

export const inject = ['tools', 'systemPrompt', 'agentPresets']

export function mainRow(ctx) {
  const rows = [...ctx.loader.entries()].filter(e => e.options.name === 'dsh-ops')
  if (rows.some(e => Object.hasOwn(e.options.config?.presets ?? {}, ID))) return 'legacy'
  if (rows.length > 1) return 'conflict'
  const row = rows[0]
  if (!row) return 'absent'
  if (row.id !== 'include:dsh-ops') return 'unknown'
  // 两条宿主线的 FiberState 都是仅 TypeScript 可见的 const enum，ACTIVE = 2。
  return row.disabled ? 'disabled' : row.fiber?.state === 2 ? 'active' : 'inactive'
}

export const opsRow = ctx => [...ctx.loader.entries()].find(e => e.id === 'include:dsh-ops' && e.options.name === 'dsh-ops')

// 已装配的预设不能热切回原生，也不能沿用同名新实例的身份。
export function opsProblem(ctx, state, row = mainRow(ctx)) {
  if (['conflict', 'legacy', 'unknown'].includes(row)) return row
  if (!state.ops) return
  if (row !== 'active') return row
  if (!state.opsOwner || state.opsOwner !== opsRow(ctx)?.fiber) return 'replaced'
}

// 没有主行时只定位清单；未启用的分支不执行 OPS 代码。
export async function resolveOps(ctx, enabled) {
  const row = mainRow(ctx)
  if (['conflict', 'legacy', 'unknown'].includes(row)) throw Error(row)
  if (!enabled) return { status: 'off' }
  if (row === 'disabled' || row === 'inactive') return { status: row }
  try {
    if (row === 'absent') {
      createRequire(import.meta.url).resolve('dsh-ops/package.json')
      return { status: 'unmounted' }
    }
    return { status: 'loaded', api: await loadOps() }
  } catch (e) {
    if (['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND'].includes(e?.code)) return { status: row === 'absent' ? 'missing' : 'unresolved' }
    if (e?.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED' || e?.code === 'OPS_API') return { status: 'api' }
    throw Error('opsLoad', { cause: e })
  }
}

// 保留 ./ops 原有的 API 或 null 返回契约。
export async function selectOps(ctx, enabled) {
  return (await resolveOps(ctx, enabled)).api ?? null
}

async function loadOps() {
  const require = createRequire(import.meta.url)
  const { version } = require('dsh-ops/package.json')
  const { integration, diagnose } = await import('dsh-ops/integration')
  if (typeof integration !== 'function' || typeof diagnose !== 'function') throw Object.assign(Error('OPS_API'), { code: 'OPS_API' })
  return { integration, diagnose, version }
}

export async function apply(ctx, config) {
  if (!scopeOf(ctx)) throw Error('必须在 REA 预设内加载')
  const { integration } = await loadOps()
  const plugin = integration({
    preset: ID, enabled: true, profile: 'ptc', files: true, residentTools: true,
    shell: config.shell, hidePwsh: false, discovery: config.discovery,
    replaceOfficial: false, promptPolicy: true, disclosurePolicy: 'on-demand',
  })
  await ctx.plugin(plugin).await()
}
