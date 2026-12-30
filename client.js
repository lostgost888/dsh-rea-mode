/** settings.section: paid models and local processes are never started on mount or refresh. */
window.__ModuleLoader__.load({
  id: '@lostgost/dsh-rea-mode',
  factory(require) {
    const PKG = '@lostgost/dsh-rea-mode'
    const NS = 'localReaMode'
    const UI = `${PKG}.ui`
    const SLOT = 'settings.section'
    const OPS = ['enabled', 'shell', 'discovery']
    const statuses = ['compatible', 'incompatible', 'detected', 'missing', 'unknown']
    const labels = {
      title: ['REA 分析模式', 'REA analysis mode'],
      refresh: ['重新扫描', 'Rescan'],
      refreshHint: ['扫描只读取配置和本机组件。仅选用 REA 预设的会话会正常连接 REA。', 'Scanning only reads settings and local component information. Only sessions using the REA preset connect to REA during normal use.'],
      read: ['正在读取宿主状态…', 'Reading host status…'],
      save: ['保存并重新核对', 'Save and check again'],
      saving: ['正在保存并重新读取宿主…', 'Saving and reading settings back from the host…'],
      saved: ['已保存并读回。实际可用性以宿主状态为准。', 'Settings saved and read back. Availability is shown separately.'],
      discard: ['放弃修改', 'Discard changes'],
      dirty: ['有未保存的修改。', 'There are unsaved changes.'],
      conflict: ['宿主配置已变化，草稿未覆盖宿主。请记下需要保留的修改，再放弃草稿并重新编辑。', 'Host settings changed. Your draft has not overwritten them. Note any changes you want to keep, then discard the draft and edit again.'],
      readError: ['读取宿主失败', 'Could not read host settings'],
      offline: ['宿主连接已断开。重新连接并读回状态后才能继续。', 'Host disconnected. Wait for reconnection and a fresh status check.'],
      saveError: ['未能确认保存', 'Could not confirm save'],
      probeError: ['连接检测请求失败', 'Connection check request failed'],
      readOnly: ['当前配置只读。管理接口仅供所有者使用，授权由宿主校验。', 'Settings are read-only. Management requests are authorized by the host and restricted to the owner.'],
      manual: ['REA 会话启动条件', 'REA session readiness'],
      available: ['具备启动条件', 'Ready to start'],
      unavailable: ['未就绪', 'Not ready'],
      denied: ['预设已就绪，最近的会话受阻', 'Preset ready; the last session was blocked'],
      unknown: ['未知', 'Unknown'],
      dispatch: ['专用派发', 'Dedicated dispatch'],
      effective: ['已挂载来源 {effective} 项 / 已选 {selected} 项', '{effective} sources attached / {selected} selected in saved settings'],
      attached: ['当前已挂载 {count} 个派发入口', '{count} dispatch entries currently attached'],
      dispatchOff: ['派发已关闭', 'Dispatch is off'],
      work: ['工作模式', 'Mode'],
      presetEnabled: ['启用 REA 预设', 'Enable the REA preset'],
      dispatchEnabled: ['启用跨模式派发', 'Enable cross-mode dispatch'],
      rootOnly: ['仅获准的根会话可使用 subagent_rea。这里选择派发来源，模型和思考强度由 DSH 管理。', 'Only authorized root sessions can use subagent_rea. Choose the source presets here. DSH manages model selection and reasoning effort.'],
      activeLock: ['活动 REA 会话：{count}。结束后才能更改预设、运行路径或 OPS；仍可更改派发及来源。', 'Active REA sessions: {count}. End them before editing the preset, paths, or OPS. Dispatch and sources remain editable.'],
      sources: ['派发来源', 'Dispatch sources'],
      sourceHint: ['勾选表示开放意图，不等于入口已经挂载。未适配来源不可改动，保留其原有选择。', 'A selection expresses intent; it does not mean an entry has been attached. Ineligible sources are locked and retain their selections.'],
      sourceActive: ['已挂载：{count}', 'Attached: {count}'],
      sourceMissing: ['宿主当前未列出此来源。', 'This source is not currently listed by the host.'],
      noSources: ['宿主未返回派发来源。', 'The host did not report any dispatch sources.'],
      sourceChanged: ['草稿中有已不可选的来源变更，无法保存。请放弃草稿，再修改仍可选择的来源。', 'A changed source is no longer selectable. Discard the draft and edit the sources that can still be selected.'],
      runtime: ['REA 入口与连接', 'REA entry and connection'],
      reaVersion: ['REA 版本', 'REA version'],
      loaded: ['入口已加载', 'Entry loaded'],
      notLoaded: ['入口未加载', 'Entry not loaded'],
      components: ['本机组件', 'Local components'],
      componentHint: ['确认后才启动官方流程。发现组件或安装完成不代表已验证可用。', 'Official setup starts only after confirmation. Detection or setup completion does not verify usability.'],
      install: ['安装', 'Install'],
      update: ['更新或修复', 'Update or repair'],
      installConfirm: ['确认{operation} {label}？这会下载或更改本机软件，可能影响其他使用该组件的程序。官方流程可能需要你进一步确认。', '{operation} {label}? This may download or change local software and affect other programs that use it. Official setup may require additional confirmation.'],
      proceed: ['确认并启动官方流程', 'Confirm and start official setup'],
      cancel: ['取消', 'Cancel'],
      installError: ['未能确认安装任务已启动，请先重新扫描核对状态', 'Could not confirm setup started. Rescan to check its status'],
      starting: ['正在请求启动官方流程…', 'Requesting official setup…'],
      running: ['官方流程进行中', 'Official setup in progress'],
      installUnknown: ['组件 {id} 的安装状态未知。此页可见时会重试读取，不会重新发起安装。', 'Setup status for {id} is unknown. This page will retry status checks while visible, without restarting setup.'],
      completed: ['官方流程已完成，尚需验证可用性', 'Official setup completed; verify usability separately'],
      installFailed: ['官方流程失败', 'Official setup failed'],
      installDraft: ['请先保存或放弃修改，再安装或更新组件。', 'Save or discard changes before installing or updating components.'],
      installActive: ['请先结束活动 REA 会话，再安装或更新组件。', 'End active REA sessions before installing or updating components.'],
      installUnavailable: ['当前宿主未提供安装状态，组件仅供查看。', 'Setup status is unavailable from this host. Components are view-only.'],
      compatible: ['兼容', 'Compatible'],
      incompatible: ['不兼容', 'Incompatible'],
      detected: ['已发现，未验证', 'Detected, unverified'],
      missing: ['未发现', 'Not found'],
      entry: ['REA 入口（可选）', 'REA entry (optional)'],
      entryHint: ['留空自动查找。也可指定官方 npm 生成的 rea.cmd 绝对路径。不要填写 Node、脚本或命令。', 'Leave blank for automatic detection or enter the absolute path to an npm-generated rea.cmd. Do not enter Node, a script, or a command.'],
      auto: ['自动查找', 'Detect automatically'],
      endpoint: ['已解析入口', 'Resolved entry'],
      reload: ['入口或绑定已变化。请核对状态，结束旧会话并重新加载 REA 插件后再检测连接。', 'The entry or binding changed. Check its status, end old sessions, and reload the REA plugin before testing the connection.'],
      permission: ['仅使用可信入口。REA 遵循会话文件策略，不自动提权。文件沙箱不隔离网络，受限会话中的临时写入可能失败。', 'Use a trusted entry only. REA follows the session file policy without elevation. The file sandbox does not isolate the network and may block temporary writes.'],
      connection: ['启动本地连接检测', 'Start local connection check'],
      probing: ['正在检测本地连接…', 'Checking the local connection…'],
      probeHint: ['点击后才在只读沙箱中临时启动 REA，检查私有 MCP 连接、工具列表和关闭情况。不调用模型，不向会话发布工具。', 'Only on request, starts REA in a read-only sandbox to check the private MCP connection, tool list and shutdown. No model is called or tools published to sessions.'],
      probeNeedsSave: ['先保存或放弃草稿，再检测连接。', 'Save or discard the draft before checking the connection.'],
      probeNeedsEntry: ['未解析到 REA 入口，请核对安装和入口后重新扫描。', 'No REA entry resolved. Check your installation and entry, then rescan.'],
      probe: ['最近一次 MCP 连接与关闭检测', 'Last MCP connection and shutdown check'],
      verified: ['最近一次实际会话验证', 'Last actual session check'],
      ownership: ['工具归属', 'Tool ownership'],
      snapshotTime: ['状态截至 {time}，会话变化后请刷新。', 'Status as of {time}. Refresh after session changes.'],
      sessionHint: ['新建会话时选择 REA 预设，再回到这里点「重新扫描」查看会话验证结果。连接检测只检查本机组件。', 'Start a session with the REA preset, then return here and select Rescan to check the session. The connection check only tests local components.'],
      stale: ['历史结果，不代表当前会话状态', 'Previous result, not the current session status'],
      probeStale: ['当前入口需重新检测', 'Check the current entry again'],
      unchecked: ['未检测', 'Not checked'],
      checked: ['{time} · {count} 个工具', '{time} · {count} tools'],
      passed: ['通过', 'Passed'],
      failed: ['未通过', 'Failed'],
      ops: ['OPS 联动（可选）', 'OPS integration (optional)'],
      opsHint: ['联动默认开启。装配时未安装、停用或关闭联动可使用原生 PTC；已启动的会话不会自动切换后端。下方开关不修改 OPS 主配置。', 'Integration is on by default. Native PTC can be used if OPS is absent or disabled at setup. Running sessions never switch backends automatically. These switches do not change the main OPS configuration.'],
      backend: ['当前后端', 'Current backend'],
      native: ['原生 PTC', 'Native PTC'],
      blocked: ['已阻止启动', 'Blocked'],
      notUsed: ['未使用', 'Not used'],
      enabled: ['联动 OPS', 'Use OPS when available'],
      shell: ['启用 OPS Bash', 'Enable OPS Bash'],
      discovery: ['启用按需加载', 'Enable on-demand loading'],
      main: ['OPS 主行', 'Main OPS entry'],
      module: ['OPS 联动状态', 'OPS integration status'],
      ops_off: ['已在 REA 设置中关闭联动', 'Integration is off in REA settings'],
      ops_missing: ['未找到已安装的 OPS', 'No OPS installation found'],
      ops_unmounted: ['已找到 OPS，主行未挂载', 'OPS found, main entry not mounted'],
      ops_disabled: ['OPS 主行已停用', 'Main OPS entry disabled'],
      ops_revoked: ['OPS 已停用或移除，旧绑定失效。确认退出后，如需增强请先恢复 OPS，再重新加载 REA 插件。', 'OPS is no longer active. The old binding is invalid. Confirm shutdown, restore OPS if needed, then reload the REA plugin.'],
      ops_inactive: ['OPS 主行未激活', 'Main OPS entry inactive'],
      ops_unresolved: ['OPS 模块或依赖解析失败。请检查安装并重新加载 REA 插件。', 'OPS or a dependency could not be resolved. Check the installation and reload the REA plugin.'],
      ops_api: ['OPS 未提供所需接口。请核对兼容性并重新加载 REA 插件。', 'Required OPS API unavailable. Check compatibility and reload the REA plugin.'],
      ops_resolved: ['模块可解析，预设未绑定', 'Module resolved, preset not bound'],
      ops_assembled: ['已装配，尚无当前会话验证', 'Configured, not verified in a current session'],
      ops_verified: ['已有活动 REA 会话通过验证', 'Verified in an active REA session'],
      ops_replaced: ['主行已替换，旧绑定失效。请重新加载 REA 插件。', 'Main entry replaced. Reload the REA plugin to renew the binding.'],
      ops_reload: ['主行已变化，重新加载 REA 插件可重试联动', 'Main entry changed. Reload the REA plugin to retry integration.'],
      ops_diagnose: ['REA 会话的 OPS 诊断失败。确认退出并检查 OPS 后重新加载 REA 插件。', 'OPS diagnostics failed. Confirm shutdown, check OPS, then reload the REA plugin.'],
      binding: ['预设绑定', 'Preset binding'],
      bound: ['已绑定', 'Bound'],
      unbound: ['未绑定', 'Not bound'],
      confirmOff: ['确认停用预设，停止接收新的 REA 工作。', 'Disable the preset and stop accepting new REA work.'],
      confirmEntry: ['确认信任新的入口选择，允许在连接检测或 REA 会话中启动。', 'Trust the new entry selection for connection checks and REA sessions.'],
      invalidReply: ['宿主响应不完整，请刷新后重试。', 'The host returned an incomplete response. Refresh and try again.'],
    }

    const codec = (name, parse) => ({ mode: 'strict', typeSymbol: `${PKG}#${name}`, create: () => ({ parse }) })
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
    const isConfig = value => object(value) && Object.keys(value).length === 5 && typeof value.presetEnabled === 'boolean' &&
      typeof value.dispatchEnabled === 'boolean' && Array.isArray(value.allowedSourcePresets) &&
      value.allowedSourcePresets.every(id => typeof id === 'string') && object(value.ops) &&
      Object.keys(value.ops).length === OPS.length && OPS.every(key => typeof value.ops[key] === 'boolean') &&
      object(value.rea) && Object.keys(value.rea).length === 1 && typeof value.rea.entry === 'string'
    const isComponent = item => object(item) && statuses.includes(item.status) &&
      (item.version === null || typeof item.version === 'string') &&
      ['id', 'label', 'detail', 'action'].every(key => typeof item[key] === 'string') && !!item.id &&
      (item.enabled === undefined || typeof item.enabled === 'boolean')
    const isInstaller = job => job == null || (object(job) && typeof job.id === 'string' && Number.isFinite(job.time) &&
      typeof job.message === 'string' && ['running', 'completed', 'failed'].includes(job.state))
    const running = health => health?.installer?.state === 'running'
    const canInstall = ({ host, health, busy, draft, conflict }, item) => host?.writable === true && !busy && !draft && !conflict &&
      health?.installer !== undefined && !health.installBlock && !running(health) && health.active === 0 && health.components.includes(item) && item.enabled === true
    const canProbe = ({ health, busy, draft }) => !busy && !draft && !running(health) && !!health?.endpoint && !health.requiresReload && !health.probeBlock
    const result = codec('Result', value => value)
    const REMOTE = { package: PKG, descriptors: ['getSettings', 'getHealth', 'saveSettings', 'probeRuntime', 'installComponent'].map(method => ({
      id: `${PKG}#${NS}/${method}`, namespace: NS, service: NS, method, invocation: { kind: 'direct' }, result,
      parameters: [{ name: 'input', wire: 'input', source: 'json', codec: codec(`${method}Input`, value => {
        if (object(value) && (method === 'saveSettings'
          ? Object.keys(value).length === 2 && typeof value.revision === 'string' && isConfig(value.config)
          : method === 'installComponent' ? Object.keys(value).length === 3 && typeof value.revision === 'string' &&
            typeof value.id === 'string' && !!value.id && value.confirm === true : Object.keys(value).length === 0)) return value
        throw new Error(`Invalid ${NS}/${method} input`)
      }) }],
    })) }

    const configKey = c => JSON.stringify([c.presetEnabled, c.dispatchEnabled, [...c.allowedSourcePresets].sort(),
      ...OPS.map(key => c.ops[key]), c.rea.entry])
    const lockedChanged = (a, b) => a.presetEnabled !== b.presetEnabled || OPS.some(key => a.ops[key] !== b.ops[key]) ||
      a.rea.entry !== b.rea.entry
    const isCheck = v => Number.isFinite(v?.time) && Number.isFinite(v?.count)

    function createModel(ctx) {
      let state = { host: null, draft: null, conflict: false, busy: '', health: null, errors: [], saved: false, lastProbe: null, pending: null, tracking: null }
      let mounted, disposed = false, refreshPending = false
      const listeners = new Set()
      const publish = patch => {
        if (disposed) return
        state = { ...state, ...patch }
        for (const listener of listeners) listener()
      }
      const generation = ctx.connection?.generation
      const offline = () => typeof generation?.getSnapshot === 'function' && !generation.getSnapshot()
      if (typeof generation?.subscribe === 'function') ctx.effect(() => generation.subscribe(() => {
        if (offline()) publish({ health: null, pending: null, saved: false, errors: [['readError', { offline: true }]] })
      }), `${PKG}: connection`)
      async function call(method, input = {}) {
        await (mounted ??= Promise.resolve().then(() => ctx.get('remote').$mount(REMOTE)).catch(error => {
          mounted = undefined
          throw error
        }))
        if (disposed) return
        if (offline()) throw { offline: true }
        const service = ctx.get(`remote:${NS}`) ?? ctx.get(`remote.${NS}`)
        const reply = await service[method](input)
        if (reply?.ok === false) throw reply.error
        if (reply?.ok !== true) throw { invalidReply: true }
        return reply.value
      }
      async function read() {
        const [host, health] = await Promise.all([call('getSettings'), call('getHealth')])
        if (disposed) return
        if (offline()) throw { offline: true }
        if (typeof host?.revision !== 'string' || typeof host.writable !== 'boolean' || !isConfig(host.config) ||
            typeof health?.manual !== 'boolean' || !Number.isFinite(health.active) || !Array.isArray(health.sources) ||
            !['native', 'ops', 'blocked'].includes(health.backend) || !Array.isArray(health.components) || !health.components.every(isComponent) ||
            !isInstaller(health.installer) || new Set(health.components.map(item => item.id)).size !== health.components.length ||
            (health.installBlock !== undefined && typeof health.installBlock !== 'string') ||
            typeof health.endpoint !== 'string' || typeof health.selection !== 'string' || typeof health.requiresReload !== 'boolean' ||
            health.sources.some(source => typeof source?.id !== 'string' || typeof source.name !== 'string')) throw { invalidReply: true }
        const draft = state.draft && configKey(state.draft) !== configKey(host.config) ? state.draft : null
        const conflict = !!draft && (state.conflict || host.revision !== state.host.revision || configKey(host.config) !== configKey(state.host.config))
        publish({ host, health: { ...health, refreshed: Date.now() }, draft, conflict, lastProbe: null,
          tracking: running(health) ? health.installer.id : null })
      }
      async function run(kind, input) {
        if (disposed) return
        if (state.busy) { if (kind === 'read') refreshPending = true; return }
        publish({ busy: kind, errors: [], saved: false, pending: null })
        const errors = []
        let acknowledged = false, lastProbe = null, readOk = false
        try {
          if (kind === 'save') {
            if ((await call('saveSettings', input))?.saved !== true) throw { invalidReply: true }
            acknowledged = true
          } else if (kind === 'install') {
            if ((await call('installComponent', input))?.started !== true) throw { invalidReply: true }
            publish({ tracking: input.id })
          } else if (kind === 'probe') {
            lastProbe = await call('probeRuntime')
            if (!isCheck(lastProbe) || typeof lastProbe.ok !== 'boolean') throw { invalidReply: true }
          }
        } catch (error) { errors.push([`${kind}Error`, error]) }
        if (disposed) return
        let readError
        do {
          refreshPending = false
          try { await read(); readOk = true } catch (error) { readOk = false; readError = error }
        } while (refreshPending && !disposed)
        if (disposed) return
        if (!readOk) { errors.push(['readError', readError]); publish({ health: null }) }
        if (acknowledged && readOk && state.draft) errors.push(['saveError', { invalidReply: true }])
        publish({ busy: '', errors, saved: acknowledged && readOk && !state.draft,
          lastProbe: isCheck(lastProbe) && typeof lastProbe.ok === 'boolean' ? lastProbe : null })
      }
      return {
        getSnapshot: () => state,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
        refresh: () => run('read'),
        edit(change) {
          if (state.busy || state.conflict || !state.host?.writable || !state.health || running(state.health)) return
          const draft = change(state.draft ?? state.host.config)
          publish({ draft: configKey(draft) === configKey(state.host.config) ? null : draft, saved: false, pending: null })
        },
        discard() { if (!state.busy) publish({ draft: null, conflict: false, errors: [], saved: false }) },
        save() {
          const { host, draft, health, conflict } = state
          if (!host?.writable || !draft || !health || running(health) || conflict || (health.active > 0 && lockedChanged(draft, host.config))) return
          return run('save', { revision: host.revision, config: draft })
        },
        probe() {
          if (canProbe(state)) return run('probe')
        },
        requestInstall(item) {
          if (canInstall(state, item)) publish({ pending: item })
        },
        cancelInstall() { if (state.pending) publish({ pending: null }) },
        confirmInstall(item) {
          if (state.pending !== item || !canInstall(state, item)) return
          return run('install', { id: item.id, revision: state.host.revision, confirm: true })
        },
        watchInstaller(view) {
          const tick = () => {
            if (!view.hidden && !state.busy && state.tracking !== null && !offline()) void run('read')
          }
          let timer
          const sync = () => {
            clearInterval(timer)
            if (!view.hidden) timer = setInterval(tick, 4000)
          }
          view.addEventListener('visibilitychange', sync)
          sync()
          return () => { clearInterval(timer); view.removeEventListener('visibilitychange', sync) }
        },
        dispose() { disposed = true; listeners.clear() },
      }
    }

    function createPage(React, model, locale) {
      const h = React.createElement
      const t = locale.bind(UI)
      const subscribeLocale = (fn) => locale.subscribe(fn)
      const getLocale = () => locale.getSnapshot()
      const token = name => `var(--dsw-alias-${name})`
      const hint = { margin: '4px 0', color: token('label-secondary'), fontSize: 12, lineHeight: 1.6, overflowWrap: 'anywhere' }
      const control = { background: token('bg-layer-1'), color: token('label-primary'), border: `1px solid ${token('border-l2')}`,
        borderRadius: 6, padding: '6px 10px', font: 'inherit' }
      const line = { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 10px' }
      const group = (key, ...items) => h('section', { style: { borderTop: `1px solid ${token('border-l1')}`, padding: '12px 0' } },
        h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, t(key)), ...items)
      const note = (key, params, props) => h('p', { style: hint, ...props }, t(key, params))
      const button = (key, onClick, disabled, primary, label, ref) => h('button', { type: 'button', onClick, disabled, 'aria-label': label, ref,
        style: { ...control, opacity: disabled ? 0.55 : 1, cursor: disabled ? 'default' : 'pointer',
          ...(primary && !disabled ? { borderColor: token('brand-primary') } : {}) } }, t(key))
      const checkbox = (label, checked, disabled, onChange) => h('label', { style: { display: 'flex', gap: 6, alignItems: 'baseline' } },
        h('input', { type: 'checkbox', checked, disabled, onChange: e => onChange(e.target.checked),
          style: { flex: 'none', margin: '0 3px', accentColor: token('brand-primary') } }), h('span', null, label))

      return function SettingsPage() {
        const { active: language } = React.useSyncExternalStore(subscribeLocale, getLocale)
        const state = React.useSyncExternalStore(model.subscribe, model.getSnapshot)
        const [consent, setConsent] = React.useState(null)
        const { host, draft, busy, health, conflict, errors, saved, lastProbe } = state
        const confirmed = consent?.draft === draft ? consent?.keys ?? {} : {}
        const c = draft ?? host?.config
        const job = health?.installer
        const installing = state.tracking !== null
        React.useEffect(() => installing ? model.watchInstaller(document) : undefined, [installing])
        React.useEffect(() => model.cancelInstall, [])
        const cancelRef = React.useRef(null)
        const triggerRef = React.useRef(null)
        const sectionRef = React.useRef(null)
        React.useLayoutEffect(() => {
          if (state.pending) cancelRef.current?.focus()
          else if (triggerRef.current) {
            const trigger = triggerRef.current
            triggerRef.current = null
            const target = trigger.isConnected && !trigger.disabled ? trigger : sectionRef.current
            target?.focus({ preventScroll: true })
          }
        }, [state.pending])
        const disabled = !!busy || !host?.writable || !health || conflict || installing
        const locked = disabled || health.active > 0
        const sources = health?.sources ?? []
        const savedSources = host?.config.allowedSourcePresets ?? []
        const pendingSources = c?.allowedSourcePresets ?? []
        const missing = pendingSources.filter(id => !sources.some(source => source.id === id))
        const eligible = sources.filter(source => source.active > 0)
        const confirmations = !draft ? [] : [
          ...(host.config.presetEnabled && !draft.presetEnabled ? ['confirmOff'] : []),
          ...(draft.rea.entry !== host.config.rea.entry ? ['confirmEntry'] : []),
        ]
        const change = model.edit
        const checkText = value => isCheck(value) ? t('checked', { time: new Date(value.time).toLocaleString(language), count: value.count }) : t('unchecked')
        const probe = lastProbe ?? health?.probe
        const outcome = value => t(value == null ? 'unchecked' : value ? 'passed' : 'failed')
        const probeText = !isCheck(probe) ? (health ? t('unchecked') : t('unknown')) :
          `${t(probe.ok ? 'passed' : 'failed')} · ${checkText(probe)}${health?.requiresReload || !health?.endpoint ? ` · ${t('probeStale')}` : ''}`
        const stateLine = (key, value) => h('div', { key, style: line }, h('strong', null, t(key)), h('span', null, value))
        const opsKey = `ops_${health?.opsStatus}`
        const opsText = Object.hasOwn(labels, opsKey) ? [health.opsVersion, t(opsKey)].filter(Boolean).join(' · ') : health?.module ?? t('unknown')
        const backend = health?.backend === 'ops' ? 'OPS' : t(health?.backend ?? 'unknown')
        const editSource = (id, enabled) => change(config => ({ ...config, allowedSourcePresets: enabled
          ? [...new Set([...config.allowedSourcePresets, id])] : config.allowedSourcePresets.filter(value => value !== id) }))
        const unavailableEdit = !!health && [...new Set([...savedSources, ...pendingSources])].some(id =>
          savedSources.includes(id) !== pendingSources.includes(id) && !sources.some(source => source.id === id && source.selectable))
        const blockedSave = disabled || !draft || unavailableEdit || (health.active > 0 && lockedChanged(draft, host.config)) ||
          confirmations.some(key => !confirmed[key])
        const waiting = busy && t(busy === 'save' ? 'saving' : busy === 'probe' ? 'probing' : busy === 'install' ? 'starting' : 'read')
        const componentRow = item => {
          const operation = item.status === 'missing' ? 'install' : 'update'
          const blocked = !canInstall(state, item)
          return h('div', { key: item.id, style: { padding: '8px 0' } },
            h('div', { style: line }, h('strong', null, item.label), item.version && h('span', null, item.version),
              h('span', null, t(item.status)), button(operation, event => {
                triggerRef.current = event.currentTarget
                model.requestInstall(item)
              }, blocked || state.pending === item,
                false, `${t(operation)} ${item.label}`)),
            item.detail && h('p', { style: hint }, item.detail),
            item.action && h('p', { style: hint }, item.action),
            state.pending === item && h('div', { role: 'group', 'aria-label': item.label, style: { ...control, marginTop: 6 } },
              note('installConfirm', { operation: t(operation), label: item.label }, { role: 'status' }),
              h('div', { style: line }, button('cancel', model.cancelInstall, false, false, undefined, cancelRef),
                button('proceed', () => model.confirmInstall(item), blocked, true, `${t('proceed')} · ${item.label}`))))
        }

        return h('section', { style: { color: token('label-primary'), display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 8,
          overflowWrap: 'anywhere', maxWidth: 720, paddingBottom: 20 } },
          h('header', null,
            h('div', { style: { ...line, justifyContent: 'space-between' } }, h('h2', { style: { margin: 0, fontSize: 18 } }, t('title')),
              button('refresh', model.refresh, !!busy)),
            note('refreshHint'),
            health?.refreshed && note('snapshotTime', { time: new Date(health.refreshed).toLocaleString(language) }),
            stateLine('manual', t(!health ? 'unknown' : !health.manual ? 'unavailable' : health.verified?.block ? 'denied' : 'available')),
            stateLine('backend', backend),
            health?.requiresReload && note('reload', undefined, { role: 'alert' }),
            health?.reason && h('p', { style: hint }, health.reason),
            stateLine('dispatch', !health ? t('unknown') : !host.config.dispatchEnabled ? t('dispatchOff') :
              t('effective', { effective: eligible.length, selected: savedSources.length })),
            eligible.length > 0 && h('p', { style: hint }, eligible.map(s => s.name).join(' · ')),
            health && note('attached', { count: sources.reduce((total, source) => total + (source.active ?? 0), 0) })),
          waiting && h('div', { role: 'status', style: hint }, waiting,
            h('progress', { 'aria-label': waiting, style: { width: '100%', accentColor: token('brand-primary') } })),
          errors.map(([key, error]) => h('p', { key, role: 'alert', style: { ...hint, color: token('state-error-primary') } },
            `${t(key)}：${error?.offline ? t('offline') : error?.invalidReply ? t('invalidReply') : error?.message ?? error?.code ?? String(error)}`)),
          host && !host.writable && note('readOnly'),
          health?.active > 0 && note('activeLock', { count: health.active }),
          c && group('work',
            checkbox(t('presetEnabled'), c.presetEnabled, locked, enabled => change(config => ({ ...config, presetEnabled: enabled }))),
            stateLine('binding', t(health ? health.binding ? 'bound' : 'unbound' : 'unknown'))),
          group('runtime',
            c && h('label', { style: { display: 'grid', gap: 4, margin: '8px 0', fontSize: 13 } }, t('entry'),
              h('input', { type: 'text', value: c.rea.entry, placeholder: t('auto'), disabled: locked, spellCheck: false,
                autoComplete: 'off', style: { ...control, minWidth: 0 },
                onChange: e => { const entry = e.target.value; change(config => ({ ...config, rea: { entry } })) } }),
              h('span', { style: hint }, t('entryHint'))),
            stateLine('endpoint', health ? health.endpoint || t('missing') : t('unknown')),
            health?.selection && h('p', { style: hint }, health.selection),
            health?.entryIssue && h('p', { style: hint, role: 'status' }, health.entryIssue),
            stateLine('reaVersion', health ? `${health.reaVersion || t('unknown')} · ${t(health.reaLoaded ? 'loaded' : 'notLoaded')}` : t('unknown')),
            note('permission'),
            stateLine('verified', !health ? t('unknown') : !health.verified ? t('unchecked') :
              `MCP ${outcome(health.verified.connection)} · ${t('ownership')} ${outcome(health.verified.ownership)} · PTC ${outcome(health.verified.ptc)} · OPS ${health.verified.ops === null && !health.opsVersion ? t('notUsed') : outcome(health.verified.ops)} · REA ${health.verified.version || t('unknown')} · ${checkText(health.verified)}${health.stale || health.requiresReload ? ` · ${t('stale')}` : ''}`),
            health?.manual && !health.verified?.block && health.active === 0 && note('sessionHint'),
            h('div', { role: 'status', 'aria-atomic': true }, stateLine('probe', probeText)), note('probeHint'),
            health && (draft ? note('probeNeedsSave') : !health.endpoint ? note('probeNeedsEntry') :
              health.probeBlock ? h('p', { style: hint }, health.probeBlock) : null),
            button('connection', model.probe, !canProbe(state))),
          h('div', { ref: sectionRef, tabIndex: -1, role: 'group', 'aria-label': t('components') },
            !health && installing && note('installUnknown', { id: state.tracking }, { role: 'status' }),
            health && group('components', note('componentHint'),
            job === undefined && note('installUnavailable'),
            draft && note('installDraft'), health.installBlock ? h('p', { style: hint, role: 'status' }, health.installBlock) : health.active > 0 && note('installActive'),
            job && h('div', { role: job.state === 'failed' ? 'alert' : 'status', 'aria-atomic': true },
              stateLine(job.state === 'failed' ? 'installFailed' : job.state,
                `${health.components.find(item => item.id === job.id)?.label ?? job.id} · ${new Date(job.time).toLocaleString(language)}`),
              h('p', { style: hint }, job.message),
              installing && h('progress', { 'aria-label': t('running'), style: { width: '100%', accentColor: token('brand-primary') } })),
            ...health.components.map(componentRow))),
          group('ops', note('opsHint'), stateLine('main', health?.main ?? t('unknown')), stateLine('module', `${backend} · ${opsText}`),
            c && OPS.map(key => h(React.Fragment, { key }, checkbox(t(key), c.ops[key], locked || (key !== 'enabled' && !c.ops.enabled),
              enabled => change(config => ({ ...config, ops: { ...config.ops, [key]: enabled } })))))),
          c && group('sources',
            checkbox(t('dispatchEnabled'), c.dispatchEnabled, disabled, enabled => change(config => ({ ...config, dispatchEnabled: enabled }))),
            note('rootOnly'), note('sourceHint'), health && sources.length + missing.length === 0 && note('noSources'),
            ...sources.map(source => h('div', { key: source.id, style: { padding: '5px 0' } },
              checkbox(source.name === source.id ? source.name : `${source.name} (${source.id})`, pendingSources.includes(source.id),
                disabled || !source.selectable, enabled => editSource(source.id, enabled)),
              h('p', { style: { ...hint, marginInlineStart: 26 } },
                [source.reason, t('sourceActive', { count: source.active })].filter(Boolean).join(' · ')))),
            ...missing.map(id => h('div', { key: id }, checkbox(id, true, true, () => {}), note('sourceMissing')))),
          c && h('footer', { style: { borderTop: `1px solid ${token('border-l1')}`, paddingTop: 8 } },
            conflict || unavailableEdit ? note(conflict ? 'conflict' : 'sourceChanged', undefined, { role: 'alert' }) :
              (saved || draft) && note(saved ? 'saved' : 'dirty', undefined, { role: 'status' }),
            ...confirmations.map(key => h('div', { key, style: { marginBottom: 6 } }, checkbox(t(key), !!confirmed[key], disabled,
              checked => setConsent({ draft, keys: { ...confirmed, [key]: checked } })))),
            h('div', { style: { ...line, marginTop: 8 } },
              button('discard', () => { setConsent(null); model.discard() }, !!busy || !draft),
              button('save', () => { setConsent(null); void model.save() }, blockedSave, true))))
      }
    }

    return {
      inject: ['remote', 'slots', 'locale', 'connection'],
      apply(ctx) {
        const React = require('react')
        const locale = ctx.get('locale')
        ctx.effect(() => locale.register(UI, Object.fromEntries(['zh', 'en'].map((language, index) =>
          [language, Object.fromEntries(Object.entries(labels).map(([key, translations]) => [key, translations[index]]))]))), `${PKG}: labels`)
        const model = createModel(ctx)
        ctx.effect(() => () => model.dispose(), `${PKG}: settings state`)
        ctx.on('connection/reset', () => { void model.refresh() })
        const Page = createPage(React, model, locale)
        const t = locale.bind(UI)
        function Entry() {
          React.useEffect(() => { void model.refresh() }, [])
          return React.createElement(Page)
        }
        ctx.slots.inject(SLOT, () => ctx.slots.register({ name: SLOT, id: 'local-rea-mode-settings', order: 27,
          locale: UI, label: () => t('title') }, Entry))
      },
    }
  },
})
