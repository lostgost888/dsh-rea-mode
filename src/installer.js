import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, realpath, lstat, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { win32 as path } from 'node:path'
import { componentRoot, components, ensureStorage, activate, receiptEntry } from './locations.js'
import { inspectInstallation, signedVersion } from './discovery.js'
import { localPath } from './policy.js'

const run = promisify(execFile)
const names = { rea: 'REA MCP', java: 'Eclipse Temurin JDK', ghidra: 'Ghidra', jadx: 'JADX Headless MCP', apktool: 'Apktool', wabt: 'WABT' }
const messages = {
  cancelled: '已取消或没有在本机确认，未切换安装。',
  npm: '找不到受信的 npm/npx，或该安装器的运行环境不受支持。请检查 REA 官方前置条件。',
  setup: '官方 REA setup 未完成。请检查网络、npm 和外部运行环境，原入口保留。',
  verify: '新发行件与当前要求不匹配或来源未能核实，未切换。',
  receipt: '外部组件记录无法核实，请核对安装目录。',
  storage: '独立安装目录不可用或路径发生重定向。',
  busy: '已有活动会话或组件状态变化，未切换。',
  aborted: '安装中断或超时。请确认安装器已退出后重新检测。',
}

// Only a local Windows user may authorize software installation. No workspace,
// renderer or RPC input becomes a shell command, script, URL, version or path.
async function consent(id, signal) {
  const system = process.env.SystemRoot
  const ps = path.join(system, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const prompt = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms;
    $p='安装或更新 ${names[id]}？将联网获取官方发行版，保存在本机用户的 REA-Components 目录，不替换其他客户端的安装。';
    $r=[System.Windows.Forms.MessageBox]::Show($p,'DSH · REA',[System.Windows.Forms.MessageBoxButtons]::YesNo,[System.Windows.Forms.MessageBoxIcon]::Question,[System.Windows.Forms.MessageBoxDefaultButton]::Button2,[System.Windows.Forms.MessageBoxOptions]::DefaultDesktopOnly); if ($r -ne 'Yes') {exit 2}`
  await run(ps, ['-NoLogo','-NoProfile','-NonInteractive','-STA','-Command',prompt], {
    cwd: path.dirname(ps), env: { SystemRoot: system, WINDIR: system, PATH: path.join(system,'System32'),
      PSModulePath: path.join(path.dirname(ps),'Modules') }, windowsHide: true, timeout: 120000, signal,
  }).catch(() => { throw Error('cancelled') })
}

async function npmLauncher() {
  const system = process.env.SystemRoot
  const {stdout} = await run(path.join(system,'System32/reg.exe'), ['query','HKLM\\SOFTWARE\\Node.js','/v','InstallPath','/reg:64'],
    {cwd:system,env:{SystemRoot:system,WINDIR:system},timeout:4000,windowsHide:true,maxBuffer:4096})
  const trusted = /InstallPath\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1].trim()
  if (!localPath(trusted)) throw Error('npm')
  for (const dir of process.env.PATH.split(';')) {
    if (!localPath(dir) || path.resolve(dir).toLowerCase() !== path.resolve(trusted).toLowerCase()) continue
    const shim = path.join(dir,'npx.cmd')
    try { await lstat(shim) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
    const exe = path.join(dir,'node.exe'), cli = path.join(dir,'node_modules/npm/bin/npx-cli.js')
    try { await lstat(exe); await lstat(cli) } catch (e) { if (e.code === 'ENOENT') continue; throw e }
    for (const file of [shim,exe,cli]) {
      if (!(await lstat(file)).isFile() || (await realpath(file)).toLowerCase() !== file.toLowerCase()) throw Error('npm')
    }
    if (!/^\d+\.\d+\.\d+$/.test(await signedVersion(exe))) throw Error('npm')
    return { exe, cli, dir }
  }
  throw Error('npm')
}

// Official npm setup in its own fresh location. No installer runs in the
// project or reads a client's settings, auth file, provider secrets or npmrc.
export function setupArguments(cli, version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw Error('verify')
  return [cli, '--yes', '--ignore-scripts', '--registry=https://registry.npmjs.org/',
    `rea-agents@${version}`, 'setup', '--skill=false', '--json']
}

async function installRea(root, signal, staged) {
  const { exe, cli, dir } = await npmLauncher().catch(() => { throw Error('npm') })
  const response = await fetch('https://registry.npmjs.org/rea-agents/latest', {signal,redirect:'error'})
  if (!response.ok) throw Error('setup')
  const {name,version,dist} = await response.json()
  const args = setupArguments(cli,version)
  if (name !== 'rea-agents' || dist?.tarball !== `https://registry.npmjs.org/rea-agents/-/rea-agents-${version}.tgz` ||
      !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(dist.integrity)) throw Error('verify')
  const system = process.env.SystemRoot, directory = `setup-${randomUUID()}`
  const cwd = path.join(root, 'rea', directory), cache = path.join(cwd,'cache')
  await mkdir(cwd)
  if ((await realpath(cwd)).toLowerCase() !== cwd.toLowerCase()) throw Error('storage')
  staged.path = cwd
  staged.original = await lstat(cwd, {bigint:true})
  // npm's --yes covers only the package prompt approved above, not REA's own
  // setup. Do not pass client/--all-detected/--yes to the REA installer.
  const env = { SystemRoot:system, WINDIR:system, OS:'Windows_NT', PATH:`${dir};${system}\\System32`,
    ComSpec:path.join(system,'System32/cmd.exe'), PATHEXT:'.COM;.EXE;.BAT;.CMD', HOME:cwd, USERPROFILE:cwd,
    LOCALAPPDATA:cwd, APPDATA:cwd, TEMP:cwd, TMP:cwd, REA_HOME:path.join(cwd,'home'),
    npm_config_cache:cache, npm_config_userconfig:path.join(cwd,'user.npmrc'), npm_config_globalconfig:path.join(cwd,'global.npmrc'),
    npm_config_engine_strict:'true', npm_config_audit:'false', npm_config_fund:'false', npm_config_update_notifier:'false' }
  const result = await run(exe,args,{cwd,env,windowsHide:true,timeout:600000,signal,maxBuffer:4*1024*1024}).catch(e => {
    staged.uncertain = !!e.killed || !!e.signal || signal.aborted
    throw Error('setup')
  })
  const report = JSON.parse(result.stdout)
  if (!['ready','needs_human'].includes(report.status) || !Array.isArray(report.appliedActions) || report.appliedActions.length) throw Error('setup')
  const keys = (await readdir(path.join(cache,'_npx'))).filter(k => /^[a-f0-9]{16}$/.test(k))
  if (keys.length !== 1) throw Error('verify')
  const info = {directory, version, digest:dist.integrity, key:keys[0]}
  return {id:'rea',info,entry:receiptEntry(root,'rea',info), runner: exe}
}

async function install(id, state, signal) {
  const root = componentRoot(), config = state.discovery
  await consent(id,signal)
  const before = await inspectInstallation(config)
  if (!before.components.find(c => c.id === id)?.enabled) throw Error('verify')
  await ensureStorage(root,id)
  const staged = {}
  try { return await prepare(id,state,signal,root,before,staged) } finally {
    if (!staged.committed && staged.original && !staged.uncertain && state.problem !== 'cleanup' &&
        path.dirname(staged.path) === path.join(root,'rea') && (await realpath(staged.path)) === staged.path) {
      const st=await lstat(staged.path,{bigint:true})
      if (st.isDirectory() && st.ino === staged.original.ino && st.dev === staged.original.dev) {
        await rm(staged.path,{recursive:true,maxRetries:2})
      }
    }
  }
}

async function prepare(id,state,signal,root,before,staged) {
  let candidate
  if (id === 'rea') candidate = await installRea(root,signal,staged)
  else {
    const {installPortable} = await import('./portable.js')
    const {version,digest,entry} = await installPortable(id,{root,release:before.release,signal})
    const info = {version,digest,directory:path.relative(path.join(root,id),entry).split('\\')[0]}
    if (receiptEntry(root,id,info) !== entry) throw Error('verify')
    candidate = {id,info,entry}
  }
  const check = await inspectInstallation({...state.discovery,candidate})
  const item = check.components.find(c => c.id === id)
  if (!['compatible','detected'].includes(item?.status) || item.version !== candidate.info.version ||
      (id === 'rea' && (!check.runtime?.unchanged() || check.endpoint !== candidate.entry))) throw Error('verify')
  if (id === 'rea' && check.runtime.argv[0].toLowerCase() !== candidate.runner.toLowerCase()) throw Error('verify')
  if (check.runtime) await state.verifyCandidate(check.runtime,signal)
  if (!state.live || state.sessions.size || state.cancelProbe || state.problem === 'cleanup') throw Error('busy')
  await activate(root,id,candidate.info,signal)
  staged.committed = true
  return item.version
}

// The callback can only be substituted by in-process unit tests, never by RPC.
export function startInstall(state, id, operation = install) {
  if (!components.includes(id) || !state.live || state.installTask || state.cancelProbe || state.sessions.size ||
      state.problem === 'cleanup' || (id === 'rea' && state.config.rea.entry)) throw Error('busy')
  const ctrl = new AbortController()
  const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(20 * 60_000)])
  const set = (phase,message) => { state.installer = { id, state: phase, message, time: Date.now() } }
  set('running', '请在本机确认。正在准备官方安装流程，请勿重复发起。')
  state.cancelInstall = ctrl
  state.installTask = Promise.resolve().then(() => operation(id,state,signal)).then(async version => {
    let message = `${names[id]} ${version} 已安装。实际连接请另行检测。`
    if (state.live) {
      try { if (!await state.reconnect?.()) message += ' 当前预设未接入；请核对设置并重新加载。' } catch { message += ' 请重新加载插件。' }
    }
    set('completed',message)
  }, error => {
    const key = signal.aborted ? 'aborted' : error?.message
    set('failed',Object.hasOwn(messages,key) ? messages[key] : '官方发行件获取或验证失败，原安装未切换。请检查网络、磁盘和兼容性。')
  }).finally(() => {
    state.cancelInstall = null
    state.installTask = null
    if (state.live) state.schedule()
  })
  state.schedule()
  return {started:true}
}
