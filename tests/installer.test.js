import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs/promises'
import { win32 as path } from 'node:path'
import { tmpdir } from 'node:os'
import { startInstall, setupArguments } from '../src/installer.js'
import { activate, current, componentRoot, receiptEntry } from '../src/locations.js'

const state = () => ({ live:true, config:{rea:{entry:''}},sessions:new Map(),schedule(){},async reconnect(){ return true } })
test('安装任务仅接受固定 ID，setup 不授权其他客户端', () => {
  const args = setupArguments('launcher','10.4.0')
  assert.ok(args.includes('--ignore-scripts') && args.includes('--registry=https://registry.npmjs.org/'))
  assert.deepEqual(args.slice(args.indexOf('setup')-1),['rea-agents@10.4.0','setup','--skill=false','--json'])
  for (const version of ['latest','1.0.0;more','--help','1.2.3/../file']) assert.throws(()=>setupArguments('launcher',version))
  for (const id of ['__proto__','other',{},'../rea','rea --force']) assert.throws(()=>startInstall(state(),id))
})
test('安装互斥、在用和未确认清理阻断；完成后重检一次', async () => {
  for (const stop of [{cancelProbe:{}},{sessions:new Map([['a',{}]])},{problem:'cleanup'},{live:false},{config:{rea:{entry:'custom'}}}]) assert.throws(()=>startInstall({...state(),...stop},'rea'))
  let starts=0, scans=0
  const s=state(), wait=Promise.withResolvers()
  s.reconnect=async()=>{scans++;return true}
  assert.deepEqual(startInstall(s,'rea',async()=>{starts++;return wait.promise}),{started:true})
  assert.equal(s.installer.state,'running');assert.throws(()=>startInstall(s,'java'))
  wait.resolve('3.4.5');await s.installTask
  assert.equal(s.installer.state,'completed');assert.equal(starts,1);assert.equal(scans,1);assert.equal(s.cancelInstall,null)
})
test('失败不泄漏路径或安装器输出，不重新接入、不自动重试',async()=>{
  const s=state();let scans=0
  s.reconnect=async()=>{scans++}
  startInstall(s,'java',async()=>{throw Error('fixture private error')});await s.installTask
  assert.equal(s.installer.state,'failed');assert.equal(scans,0); assert.doesNotMatch(s.installer.message,/private/)
  startInstall(s,'wabt',async(_id,_state,signal)=>{signal.throwIfAborted()});s.cancelInstall.abort();await s.installTask
  assert.equal(s.installer.state,'failed');assert.equal(s.installTask,null)
})
test('仅接受固定布局，取消不改变当前指针',{skip:process.platform!=='win32'},async t=>{
  const before=process.env.LOCALAPPDATA, dir=await fs.mkdtemp(path.join(tmpdir(),'rea-pointer-'))
  t.after(async()=>{
    process.env.LOCALAPPDATA=before
    assert.equal(await fs.realpath(dir),dir);assert.equal(path.dirname(dir),tmpdir());await fs.rm(dir,{recursive:true})
  })
  process.env.LOCALAPPDATA=dir
  const root=componentRoot(), version='1.2.3', digest='c'.repeat(64), directory=`${version}-${digest.slice(0,16)}-abc123abc123`
  const receipt={version,directory,digest},ctrl=new AbortController()
  assert.equal(await current(root,'java'),undefined)
  await activate(root,'java',receipt,ctrl.signal)
  assert.equal(receiptEntry(root,'wabt',receipt),path.join(root,'wabt',directory,'bin'))
  assert.throws(()=>receiptEntry(root,'jadx',{...receipt,directory:directory+'/x'}))
  assert.throws(()=>receiptEntry(root,'rea',{...receipt,directory:'../node'}))
  ctrl.abort()
  await assert.rejects(activate(root,'java',{...receipt,directory:directory.replace('abc123','def321')},ctrl.signal))
  assert.deepEqual((await current(root,'java')).info,receipt)
})
