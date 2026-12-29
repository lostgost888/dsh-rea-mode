import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

export const ID = 'rea'
const row = (id, config, name = id) => ({ id, name: `@deepseek-ai/dsh-${name}`, ...(config && { config }) })
const group = (id, isolate, config) => ({ id, name: 'cordis:group', group: true, isolate, config })

// 直接挂载专用 PTC；不从用户配置读取可执行表达式或继承其他预设的修改。
export function definition(ops, generation) {
  const preset = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-agent-preset/package.json')
  return {
    id: ID, name: 'REA', order: 7,
    description: `在当前会话中通过 DSH 原生 PTC${ops ? ' 和 OPS' : ''} 使用本机 REA 分析工具。`,
    plugins: [
      row('persona', { prefix: '当前是 REA。只处理已获许可的本地任务。仅使用 run_code 下本步 SDK 的工具。私有 MCP 不可用时停止并说明原因。不要安装或启用全局服务，不重复委派本任务。只返回必要的摘要、证据位置与限制。' +
        (ops ? '已启用 OPS 增强；核对 ops_status，按当步声明使用可选 API。' : '使用宿主原生 PTC 工具。') }),
      row('agent-instructions', { maxBytes: 65536 }), row('time-context'),
      { ...row('tool-bash'), disabled: process.platform === 'win32' },
      { ...row('tool-pwsh'), disabled: process.platform !== 'win32' },
      row('tool-fs', { applyPatch: false }), row('tool-fs-search', { sampleOverCapGlobResults: false }),
      row('tool-jobs'), row('tool-schedule'),
      row('skill-filesystem', { customSkillDirs: [join(dirname(preset), 'skills')] }),
      row('tool-skill'), row('command-goal'), row('tool-goal'),
      group('planning', { planMode: true }, [row('plan-mode', {
        section: '处于计划模式。只进行非修改性检查；用户通过 exit_plan_mode 批准计划或手动切换模式前，不执行实施工作。提交计划时说明范围、约束、验收和回退。',
      })]),
      group('compaction', { compaction: true, toolResultPruner: true }, [
        row('compaction-basic'), row('command-compact'),
        row('tool-result-pruner', { thresholdChars: 8192, headChars: 4096, tailChars: 1024 }, 'compaction-tool-result-pruner'),
      ]),
      group('delegation', {}, [
        row('tool-subagent-control', { interrupt: false }),
        row('tool-subagent', { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true, allowedAgentPresets: ['standard', ops ? 'ops-ptc' : 'ptc', ID] }),
        row('tool-subagent-fork', { provider: 'fork', toolName: 'subagent_fork' }, 'tool-subagent'),
      ]),
      row('tool-ask-user'), row('tool-todo', { allowParallelInProgress: true }),
      row('tool-web', { fetch: true, searchTimeoutMs: 60000 }),
      { id: 'tool-registry-ptc', name: '@lostgost/dsh-rea-mode/ptc' },
      row('present', undefined, 'tool-present'), row('tool-document'),
      { ...row('tool-plugin-manager', undefined, 'plugin-manager/tools'), disabled: true },
      { ...row('tool-plugin-market', undefined, 'plugin-market/tools'), disabled: true },
      ...(ops ? [{ id: 'rea-ops-integration', name: '@lostgost/dsh-rea-mode/ops', config: { shell: ops.shell, discovery: ops.discovery } }] : []),
      { id: 'rea-session', name: '@lostgost/dsh-rea-mode/session', config: { generation } },
    ],
  }
}
