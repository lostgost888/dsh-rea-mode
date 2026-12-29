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

// 是否安装与是否实际接入是两件事。未启用的分支不解析任何 OPS 模块。
export async function selectOps(ctx, enabled) {
  const row = mainRow(ctx)
  if (['conflict', 'legacy', 'unknown'].includes(row)) throw Error(row)
  if (!enabled || row !== 'active') return null
  try { return await loadOps() } catch (e) {
    if (['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_PACKAGE_PATH_NOT_EXPORTED', 'OPS_API'].includes(e.code ?? e.message)) return null
    throw e
  }
}

async function loadOps() {
  const require = createRequire(import.meta.url)
  const { version } = require('dsh-ops/package.json')
  const { integration, diagnose } = await import('dsh-ops/integration')
  if (typeof integration !== 'function' || typeof diagnose !== 'function') throw Error('OPS_API')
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
