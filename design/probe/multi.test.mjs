import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {openStore as legacy} from './sqlite.mjs'

const identity={owner:'learner',space:'history'}
const grant=(via,role='owner')=>({...identity,actor:role==='owner'?identity.owner:via,role,via,
  allowed:role==='owner'?['say','judge','read','head','amend']:['say','read','amend']})
const say=(key,text='为什么这一步可以交换？',kind='experience',links=[],origin)=>({
  v:'0.5',op:'say',key,args:{kind,text,links,...(origin?{origin}:{})}})
const judge=(key,target,value,prev=null,axis='understand')=>({
  v:'0.5',op:'judge',key,args:{target,aspect:null,axis,value,prev}})
const old=cmd=>({...cmd,v:'0.4'})
function ok(r){assert.equal(r.ok,true,r.error);return r.result}
async function race(jobs){
  await Promise.all(jobs.map(([w,op,payload])=>w('arm',{op,payload})))
  return Promise.all(jobs.map(([w])=>w('go')))
}
async function fixture(t,previous=false){
  const root=mkdtempSync(join(tmpdir(),'inquiry-multi-')),path=join(root,'shared.db')
  const workers=[]
  let admin
  t.after(async()=>{
    await Promise.all(workers.map(async w=>{
      if(w.child.connected){await w('close').catch(()=>{});if(w.child.connected)w.child.disconnect()}
      await w.exit
    }))
    admin?.close()
    rmSync(root,{recursive:true,force:true,maxRetries:3})
  })
  admin=(previous?legacy:(await import('./shared-store.mjs')).openStore)(path,identity)
  async function launch(options){
    const child=fork(new URL('./multi-worker.mjs',import.meta.url),[],{execArgv:[],stdio:['ignore','inherit','inherit','ipc']})
    const pending=new Map()
    let seq=0
    const send=(op,payload)=>new Promise((resolve,reject)=>{
      const id=++seq
      pending.set(id,{resolve,reject})
      child.send({op,payload,id})
    })
    child.on('message',({id,value,error})=>{
      const p=pending.get(id)
      pending.delete(id)
      if(error)p.reject(new Error(error));else p.resolve(value)
    })
    child.on('exit',()=>{for(const p of pending.values())p.reject(Error('EXIT'))})
    send.exit=once(child,'exit')
    send.child=child
    workers.push(send)
    send.pid=await send('open',{path,identity,legacy:previous,...options})
    return send
  }
  return {admin,path,launch}
}

test('0.4 多进程基线 · 共享同一库不等于共享消息身份、授权和交付有效性',async t=>{
  const {launch}=await fixture(t,true)
  const a=await launch({grant:{...grant('dsh'),destination:'chat'}})
  const b=await launch({grant:grant('go')})
  const c=await launch({grant:grant('dsh')})
  const cmd=old(say('m1'))
  const [x,y]=await race([[a,'send',cmd],[b,'send',cmd]])
  assert.notEqual(ok(x).id,ok(y).id)
  assert.equal(ok(await c('send',cmd)).id,x.result.id)
  const j=ok(await a('send',old(judge('j',x.result.id,'yes'))))
  ok(await b('send',old(judge('clear',x.result.id,'clear',j.id))))
  assert.equal((await a('pending')).length,1)
  await a('stop')
  assert.equal((await a('send',cmd)).error,'DENIED')
  assert.equal((await c('send',cmd)).ok,true)
})

const access=(writer,extra={})=>({...grant('ui'),writer,...extra})
const origin={authority:'host-history',source:'conversationA.message8',revision:'r1',part:'whole'}

test('0.5 三进程 · 同一来源只记一次，其他同文表达独立，转述不能占用本人原话编号',async t=>{
  const {admin,launch}=await fixture(t)
  const ports=await Promise.all(['desktop','mobile','code'].map((name,i)=>launch({
    ticket:admin.issue(access(name,i===2?{}:{originAuthority:origin.authority}))})))
  assert.equal(new Set(ports.map(p=>p.pid)).size,3)
  const [a,b,c]=ports
  const common=say('q',undefined,'experience',[],origin)
  const [x,y,z]=await race([[a,'send',common],[b,'send',common],[c,'send',common]])
  assert.equal(ok(x).id,ok(y).id)
  assert.equal(z.error,'DENIED')
  const clash=await b('send',say('other','另一段文字','experience',[],origin))
  assert.equal(clash.error,'ORIGIN_CONFLICT')
  assert.equal((await a('send',say('fake','为什么？','question',[],origin))).error,'INVALID')
  const independent=await race(ports.map(p=>[p,'send',say('next')]))
  assert.equal(new Set(independent.map(r=>ok(r).id)).size,3)
  ok(await b('send',say('m9',undefined,'experience',[],{...origin,source:'conversationA.message9'})))
  const s=await c('snapshot')
  assert.equal(s.items.length,5)
  assert.equal(s.items.filter(e=>e.args.origin).length,2)
  assert.equal(s.items.some(e=>e.args.kind==='question'),false)
})

test('0.5 三进程 · 同项相反改判只能一项成功，不同维度并存，三端重建同一历史',async t=>{
  const {admin,launch}=await fixture(t)
  const ports=await Promise.all(['desktop','mobile','code'].map(name=>launch({ticket:admin.issue(access(name))})))
  const [a,b,c]=ports
  const q=ok(await a('send',say('x'))).id
  const results=await race([[a,'send',judge('tap',q,'yes')],[b,'send',judge('tap',q,'no')],
    [c,'send',judge('tap',q,'no',null,'endorse')]])
  assert.equal(results.slice(0,2).filter(r=>r.error==='STALE').length,1)
  const first=ok(results.slice(0,2).find(r=>r.ok))
  const endorse=ok(results[2])
  const before=await c('snapshot')
  const cleared=ok(await c('send',judge('withdraw',q,'clear',first.id)))
  assert.equal((await b('send',judge('stale',q,'no',first.id))).error,'STALE')
  for(const p of ports){
    assert.deepEqual(await p('snapshot',{through:before.through,limit:1}),before)
    assert.deepEqual(new Set((await p('snapshot')).heads),new Set([endorse.id,cleared.id]))
  }
})

test('0.5 三进程连续争写 · 同入口同本地编号，120 条表达均可追溯且重放不增量',async t=>{
  const {admin,launch}=await fixture(t)
  const ports=await Promise.all(['desktop','mobile','code'].map(name=>launch({ticket:admin.issue(access(name))})))
  const block=Array.from({length:40},(_,i)=>say('local.'+i))
  const jobs=ports.map(p=>[p,'batch',block])
  const writes=await race(jobs)
  assert.deepEqual(writes.flat().sort((a,b)=>a-b),Array.from({length:120},(_,i)=>i+1))
  assert.deepEqual(await race(jobs),writes)
  const snaps=await race(ports.map(p=>[p,'snapshot',{limit:7}]))
  assert.deepEqual(snaps[0],snaps[1])
  assert.deepEqual(snaps[0],snaps[2])
  assert.equal(snaps[0].through,120)
  assert.equal(new Set(snaps[0].items.map(e=>e.id)).size,120)
  assert.equal(new Set(snaps[0].items.map(e=>e.writer)).size,3)
})

test('0.5 两名解释者 · 画像建议相反可以并存，更正自己的说法不删除另一方',async t=>{
  const {admin,launch}=await fixture(t)
  const me=await launch({ticket:admin.issue(access('learner-app'))})
  const q=ok(await me('send',say('goal','这次想自己找构造','intent')))
  const attempt=ok(await me('send',say('attempt','试着配了两项','attempt')))
  const [a,b]=await Promise.all(['teacher-a','teacher-b'].map(actor=>
    launch({ticket:admin.issue({...access(actor),role:'agent',actor,allowed:['read','say','amend']})})))
  const suggest=text=>say('advice',text,'guidance',[{as:'scope',id:q.id},{as:'evidence',id:attempt.id}])
  const result=await race([[a,'send',suggest('先演示一次')],[b,'send',suggest('先不演示')]])
  const [x,y]=result.map(ok)
  assert.deepEqual((await me('snapshot')).statements.slice(-2).map(s=>s.status),['suggestion','suggestion'])
  const undo={v:'0.5',op:'amend',key:'undo',args:{original:x.id,prev:null,change:'withdraw',replacement:null}}
  assert.equal((await b('send',undo)).error,'DENIED')
  ok(await a('send',undo))
  const {statements,heads}=await b('snapshot')
  assert.equal(statements.find(s=>s.id===x.id).status,'historical')
  assert.equal(statements.find(s=>s.id===y.id).status,'suggestion')
  assert.deepEqual(heads,[])
})

test('0.5 同名会话 · 另一端清空使已预留的旧通知失效，重试不再发，撤权只取消本端',async t=>{
  const {admin,launch}=await fixture(t)
  const ta=admin.issue(access('desktop',{destination:'session1'}))
  const a=await launch({ticket:ta})
  const b=await launch({ticket:admin.issue(access('mobile',{destination:'session1'}))})
  const q=ok(await a('send',say('q'))).id
  const cmd=judge('j',q,'no')
  const j=ok(await a('send',cmd))
  assert.equal(await a('reserve',{id:j.id,turn:'t'}),true)
  assert.deepEqual(await b('pending'),[])
  const clear=ok(await b('send',judge('j',q,'clear',j.id)))
  assert.equal(await a('attached',{id:j.id,turn:'t'}),false)
  assert.equal(ok(await a('send',cmd)).id,j.id)
  assert.deepEqual(await a('pending'),[])
  ok(await a('send',judge('other',q,'no',null,'endorse')))
  assert.equal((await a('pending')).length,1)
  assert.equal(admin.revoke(ta),true)
  await assert.rejects(a('pending'),/RESET/)
  assert.equal((await a('send',cmd)).error,'RESET')
  assert.deepEqual((await b('pending')).map(e=>e.id),[clear.id])
  const fresh=admin.issue(access('desktop',{destination:'session1'}))
  assert.deepEqual(admin.connect(fresh).pending(),[])
  assert.throws(()=>admin.connect(ta),/RESET/)
})

test('0.5 问学共享实现 · 按模型用途裁剪，跨进程更正或撤权后拒交旧上下文',async t=>{
  const {admin,launch}=await fixture(t)
  const a=await launch({ticket:admin.issue(access('desktop'))})
  const q=ok(await a('send',say('q','问题甲','question')))
  ok(await a('send',say('private','不能给另一个模型的画像','guidance')))
  const ticket=admin.issue(access('code',{allowed:['read']}))
  const request={recipient:'model-a',purpose:'lesson'}
  const b=await launch({ticket,policy:{...request,aliases:{only:q.id}}})
  const token=await b('prepare',request)
  await assert.rejects(b('release',{...request,recipient:'model-b',token}),/DENIED/)
  await assert.rejects(b('release',{...request,purpose:'export',token}),/DENIED/)
  const out=await b('release',{...request,token})
  assert.deepEqual(out.items,[{key:'only',kind:'question',text:'问题甲',speaker:'owner',links:[]}])
  await assert.rejects(b('release',{...request,token}),/RESET/)
  const next=await b('prepare',request)
  ok(await a('send',{v:'0.5',op:'amend',key:'fix',args:{original:q.id,prev:null,change:'withdraw',replacement:null}}))
  await assert.rejects(b('release',{...request,token:next}),/REFRESH/)
  const after=await b('prepare',request)
  assert.deepEqual((await b('release',{...request,token:after})).items,[])
  const last=await b('prepare',request)
  admin.revoke(ticket)
  await assert.rejects(b('release',{...request,token:last}),/RESET/)
  await assert.rejects(b('snapshot'),/RESET/)
})

test('0.5 提交后进程退出且没有收到回执，重开同一写入方只取原回执，旧版拒绝共写',async t=>{
  const {admin,path,launch}=await fixture(t)
  const ticket=admin.issue(access('desktop'))
  const a=await launch({ticket})
  const cmd=say('once')
  await assert.rejects(a('commitThenExit',cmd),/EXIT/)
  assert.equal((await a.exit)[0],0)
  const b=await launch({ticket})
  const original=ok(await b('send',cmd))
  assert.equal(original.seq,1)
  assert.equal((await b('snapshot')).through,1)
  assert.equal((await b('send',old(cmd))).error,'VERSION')
  assert.throws(()=>legacy(path,identity),/MISMATCH/)
  assert.equal((await b('send',say('once','改了正文'))).error,'KEY_REUSED')
  const renewed=admin.issue(access('desktop'))
  assert.equal((await b('send',cmd)).error,'RESET')
  assert.equal(ok(admin.connect(renewed).send(cmd)).id,original.id)
})

test('三个模拟适配器 · 直达与转发同一来源，独立引擎碰巧有相同消息号，另一次同文独立保留',async t=>{
  const {admin,launch}=await fixture(t)
  const options=(writer,format,authority)=>({ticket:admin.issue(access(writer,{originAuthority:authority})),
    adapter:{format,authority}})
  const [a,b,c]=await Promise.all([options('dsh','direct','engine-A'),options('go','relay','engine-A'),
    options('code','local',undefined)].map(launch))
  const source={thread:'thread',id:'m1',text:'这一步我还是不懂',revision:'r1',role:'user',verified:true}
  const [x,y,z]=await race([[a,'observe',source],[b,'observe',{original:source,local:'r9'}],[c,'observe',source]])
  assert.equal(ok(x).id,ok(y).id)
  assert.notEqual(ok(z).id,x.result.id)
  assert.notEqual(ok(await b('observe',{original:{...source,id:'m2'}})).id,x.result.id)
  await assert.rejects(a('observe',{...source,role:'assistant'}),/DENIED/)
  const reworded=ok(await a('observe',{...source,revision:'r2',text:'我卡在前一步'}))
  const state=await b('snapshot')
  assert.equal(state.through,4)
  assert.equal(state.items.at(-1).id,reworded.id)
  assert.equal(state.items.some(e=>e.op==='amend'),false)
})

test('同一写入方开两个会话 · 续授权不挤掉另一会话，更正目标后旧通知不再可附入',async t=>{
  const {admin,launch}=await fixture(t)
  const tab=binding=>access('desktop',{destination:'session.'+binding,binding})
  const a=await launch({ticket:admin.issue(tab('a'))})
  const b=await launch({ticket:admin.issue(tab('b'))})
  const q=ok(await a('send',say('q'))).id
  const j=ok(await b('send',judge('tap',q,'no')))
  assert.equal((await b('pending')).length,1)
  assert.deepEqual(await a('pending'),[])
  const fresh=admin.issue(tab('a'))
  assert.equal((await a('send',say('old'))).error,'RESET')
  assert.equal(await b('reserve',{id:j.id,turn:'before'}),true)
  ok(admin.connect(fresh).send({v:'0.5',op:'amend',key:'undo',args:{original:q,prev:null,change:'withdraw',replacement:null}}))
  assert.deepEqual(await b('pending'),[])
  assert.equal(await b('attached',{id:j.id,turn:'before'}),false)
  assert.equal((await b('snapshot')).statements[0].status,'historical')
})

test('间隔重开 · 新授权不接受旧票，新进程不能把本地缓存当作有效授权',async t=>{
  const {admin,path,launch}=await fixture(t)
  const ticket=admin.issue(access('mobile'))
  const mobile=await launch({ticket})
  const cmd=say('one')
  ok(await mobile('send',cmd))
  const {openStore}=await import('./shared-store.mjs')
  const other=openStore(path,identity)
  assert.ok(other.revoke(ticket))
  other.close()
  assert.equal((await mobile('send',cmd)).error,'RESET')
  const restart=openStore(path,identity)
  try{
    assert.throws(()=>restart.connect(ticket),/RESET/)
    const p=restart.connect(restart.issue(access('mobile',{allowed:['read']})))
    assert.equal(p.send(cmd).error,'DENIED')
    assert.equal(p.send({v:'0.5',op:'read',args:{after:0,through:null,limit:1}}).result.through,1)
  }finally{restart.close()}
})

test('另一进程持有写锁时得到 BUSY，原键重试后仅一次写入，快照翻页不混入新事件',async t=>{
  const {DatabaseSync}=await import('node:sqlite')
  const {path,admin,launch}=await fixture(t)
  const a=await launch({ticket:admin.issue(access('desktop'))})
  const b=await launch({ticket:admin.issue(access('code'))})
  ok(await a('send',say('m1')))
  ok(await a('send',say('m2')))
  const read={v:'0.5',op:'read',args:{after:0,through:null,limit:1}}
  const first=ok(await b('send',read))
  const lock=new DatabaseSync(path)
  const cmd=say('m3')
  try{
    lock.exec('BEGIN IMMEDIATE')
    assert.equal((await a('send',cmd)).error,'BUSY')
  }finally{lock.close()}
  assert.equal(ok(await a('send',cmd)).seq,3)
  assert.equal(ok(await a('send',cmd)).seq,3)
  const next=ok(await b('send',{...read,args:{after:first.next,through:first.through,limit:10}}))
  assert.deepEqual(next.items.map(e=>e.seq),[2])
  assert.equal(next.next,null)
  assert.equal((await b('snapshot')).through,3)
})

test('向服务提交授权只认已绑定的本人和来源，切换来源后旧回执也要重新核验',async t=>{
  const {admin,launch}=await fixture(t)
  assert.throws(()=>admin.issue(access('spoof',{actor:'not-learner'})),/DENIED/)
  const ticket=admin.issue(access('web',{originAuthority:origin.authority}))
  const a=await launch({ticket})
  const cmd=say('record',undefined,'experience',[],origin)
  ok(await a('send',cmd))
  const other=admin.issue(access('web',{originAuthority:'other'}))
  assert.equal(admin.connect(other).send(cmd).error,'DENIED')
  assert.equal((await a('send',cmd)).error,'RESET')
})

test('平台 marks 跨实例 · 两个项目使用不同局部名，理解、认可、撤回、卸载互不冒充',async t=>{
  const {admin,launch}=await fixture(t)
  const provider=admin.connect(admin.issue(access('source',{role:'provider',actor:'book',allowed:['pin']})))
  const pin=part=>ok(provider.send({v:'0.5',op:'pin',key:part,args:{resource:'one',part,revision:'r1',label:part}})).id
  const claim=pin('claim'),choice=pin('choice')
  const make=(writer,targets)=>launch({ticket:admin.issue(access(writer,{destination:'turn'})),
    policy:{targets,owner:identity.owner}})
  const a=await make('reader',{claim,choice}),b=await make('chat',{reason:choice})
  const tap={local:'choice',key:'tap',axis:'endorse',value:'no',prev:null}
  const id=await a('gesture',tap)
  await a('gesture',{...tap,local:'claim',axis:'understand',value:'yes',key:'tap2'})
  assert.deepEqual(await b('marks'),{reason:{endorse:{value:'no',prev:id}}})
  await assert.rejects(b('gesture',tap),/NOT_FOUND/)
  const undone=await b('gesture',{...tap,local:'reason',prev:id,value:'clear'})
  const marks=await a('marks')
  assert.equal(marks.claim.understand.value,'yes')
  assert.equal(marks.choice.endorse.prev,undone)
  assert.equal(marks.choice.endorse.value,'clear')
  await b('stop')
  await assert.rejects(b('marks'),/REVOKED/)
  assert.deepEqual(await a('marks'),marks)
})
