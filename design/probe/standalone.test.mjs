import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync,copyFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {openStore} from './sqlite.mjs'
import {openCore,version as v,snapshot} from './v04.mjs'
import * as previous from './v03.mjs'

function temp(t,cleanup=()=>{}){
  const root=mkdtempSync(join(tmpdir(),'inquiry-independent-'))
  t.after(()=>{cleanup();rmSync(root,{recursive:true,force:true})})
  return root
}
const identity={space:'book',owner:'learner'}
const grant={space:'book',role:'owner',actor:'learner',via:'web',allowed:['say','judge','read','amend','head']}
const say=(key,text='先看哪一步？')=>({v,op:'say',key,args:{kind:'question',text,links:[]}})
const verdict=(key,target,value,prev=null)=>({v,op:'judge',key,args:{target,aspect:null,axis:'understand',value,prev}})
function ok(response){assert.equal(response.ok,true,response.error);return response.result}

test('白名单复制独立包，在无 DSH 的两个新进程重启并重试同一操作',t=>{
  const root=temp(t)
  const manifest=JSON.parse(readFileSync(new URL('package.json',import.meta.url)))
  const out=join(root,'node_modules',manifest.name)
  mkdirSync(out,{recursive:true})
  for(const f of ['package.json',...manifest.files])copyFileSync(new URL(f,import.meta.url),join(out,f))
  const source=`
    import {version as v,snapshot} from 'inquiry-core-probe'
    import {openStore} from 'inquiry-core-probe/sqlite'
    import {services} from 'inquiry-core-probe/services'
    const s=openStore('fixture.db',${JSON.stringify(identity)})
    const ticket=process.argv[1]??s.issue(${JSON.stringify({...grant,writer:'local',destination:'turn'})})
    const {send,pending}=s.connect(ticket)
    const q=send({...(${JSON.stringify(say('one'))}),v}).result
    const j=send({v,op:'judge',key:'tap',args:{target:q.id,aspect:null,axis:'understand',value:'yes',prev:null}}).result
    const page=await snapshot(send,{limit:1})
    const host=services()
    const drop=host.provide('questions',1,()=>()=>page.items.filter(e=>e.args.kind==='question').map(e=>e.args.text))
    const client=host.mount('notebook',{questions:1},{questions:true})
    if((await client.api.questions()).length!==1)throw Error('extension')
    drop()
    console.log(JSON.stringify([q.id,j.id,page.items.length,pending().length,page.heads,ticket]))
    s.close()
  `
  const run=(...args)=>{
    const result=spawnSync(process.execPath,['--input-type=module','-e',source,...args],{
      cwd:root,encoding:'utf8',env:{SystemRoot:process.env.SystemRoot??'',NODE_PATH:''}})
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
  const first=run()
  assert.deepEqual(first.slice(2,5),[2,1,[first[1]]])
  assert.deepEqual(run(first[5]),first)
})

test('0.3 提供者撞名与换入口分裂，0.4 按稳定来源分开并跨入口回指',()=>{
  const old=previous.lab(),now=openCore(identity)
  const pin=(bind,version,actor,via)=>ok(bind({space:'book',role:'provider',actor,via,allowed:['pin']})({
    v:version,op:'pin',key:'locate',args:{resource:'book',revision:'r1',part:'a',label:'同名段落'}})).id
  for(const [bind,version] of [[old,previous.version],[now,v]]){
    const a=pin(bind,version,'provider1','web')
    assert.equal(a===pin(bind,version,'provider2','web'),version===previous.version)
    assert.equal(a===pin(bind,version,'provider1','client'),version===v)
  }
  assert.throws(()=>now({...grant,actor:'someone'}),/DENIED/)
})

test('两个连接写同一槽位、旧回执、跨时点读取和预留中断后的复核',async t=>{
  let a,b
  const path=join(temp(t,()=>{a?.close();b?.close()}),'both.db')
  a=openStore(path,identity)
  b=openStore(path,identity)

  const one=a.bind({...grant,destination:'chat'}),two=b.bind({...grant,via:'chat'})
  const q=ok(one(say('q'))),cmd=verdict('first',q.id,'yes')
  const j=ok(one(cmd))
  assert.equal(two(verdict('obsolete',q.id,'no')).error,'STALE')
  assert.ok(a.reserve('chat',j.id,'batch'))
  assert.equal(b.reserve('chat',j.id,'other'),false)
  a.close()
  assert.equal(one(cmd).error,'RESET')
  assert.equal(b.pending('chat')[0].state,'reserved')
  assert.equal(b.attached('chat',j.id,'other'),false)
  assert.ok(b.attached('chat',j.id,'batch'))
  const newer=ok(two(verdict('new',q.id,'no',j.id)))
  const again=b.bind({...grant,destination:'elsewhere'})
  assert.deepEqual(ok(again(cmd)),j)
  assert.equal(again({...cmd,args:{...cmd.args,value:'no'}}).error,'KEY_REUSED')
  assert.equal(b.pending('elsewhere').length,0)
  assert.deepEqual((await snapshot(two,{through:j.seq})).heads,[j.id])
  assert.deepEqual((await snapshot(two)).heads,[newer.id])
  assert.throws(()=>openStore(path,{...identity,owner:'another'}),/MISMATCH/)
})

test('模拟交付队列写入失败及锁竞争，判断、回执、序号和关联均原子回滚',async t=>{
  let s,db
  const path=join(temp(t,()=>{s?.close();db?.close()}),'crash.db')
  s=openStore(path,identity)
  db=new DatabaseSync(path)

  const p=s.bind({...grant,destination:'chat'}),q=ok(p(say('q')))
  const cmd=verdict('click',q.id,'yes')
  db.exec('BEGIN IMMEDIATE')
  assert.equal(p(cmd).error,'BUSY')
  db.exec("ROLLBACK; CREATE TRIGGER stop BEFORE INSERT ON ic_delivery BEGIN SELECT RAISE(ABORT,'fail'); END")
  assert.equal(p(cmd).error,'STORAGE')
  assert.equal((await snapshot(p)).items.length,1)
  assert.equal(db.prepare('SELECT count(*) n FROM ic_receipt').get().n,1)
  assert.equal(db.prepare('SELECT count(*) n FROM ic_link').get().n,0)
  db.exec('DROP TRIGGER stop')
  assert.equal(ok(p(cmd)).seq,2)
  assert.equal(s.pending('chat').length,1)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
})

test('独立端拒绝非样机库，重开后更正与依赖仍可追溯',async t=>{
  const root=temp(t),path=join(root,'new.db'),another=join(root,'old.db')
  const db=new DatabaseSync(another)
  db.exec('CREATE TABLE demo(x); PRAGMA user_version=6')
  db.close()
  assert.throws(()=>openStore(another,identity),/FOREIGN_STORE/)
  const s=openStore(path,identity),p=s.bind(grant)
  const q=ok(p(say('q')))
  const answer=ok(p({v,op:'say',key:'a',args:{kind:'account',text:'代入检验',links:[{as:'responds',id:q.id}]}}))
  ok(p({v,op:'amend',key:'undo',args:{original:q.id,prev:null,change:'withdraw',replacement:null}}))
  s.close()
  const reopened=openStore(path,identity)
  try{
    const port=reopened.bind(grant)
    assert.deepEqual((await snapshot(port)).statements,[{id:q.id,status:'historical'},{id:answer.id,status:'review'}])
    assert.equal(port(verdict('late',q.id,'yes')).error,'REVIEW')
  }finally{reopened.close()}
})
