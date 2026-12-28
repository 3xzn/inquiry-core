import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openCore,snapshot} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'
import {scene,command} from './scene.mjs'

const say=(key,text=key,links=[])=>command('say',{kind:'attempt',text,links},key)
const pair=[say('a'),say('b','乙',[{as:'dependsOn',id:{at:0}}])]

test('材料共引只增加回执，批内来源冲突整笔失败，判定不调用属性 getter',async t=>{
  const {api,source,me}=await scene(t)
  const pin=(key,label)=>command('pin',{resource:'book',revision:'v1',part:'s1',label},key)
  await assert.rejects(api.batch(source.ticket,[pin('one','A'),pin('two','B')]),{code:'CONFLICT'})
  assert.equal((await me.view()).through,0)
  const both=await api.batch(source.ticket,[pin('one','B'),pin('two','B')])
  assert.equal(both[0].id,both[1].id)
  await assert.rejects(api.batch(me.ticket,[command('read',{after:0,through:null,limit:1})]),{code:'INVALID'})
  const bad=Object.defineProperty({},'at',{enumerable:true,get(){assert.fail('不应调用')}})
  await assert.rejects(api.batch(me.ticket,[...pair,say('c','丙',[{as:'about',id:bad}])]),{code:'INVALID'})
  const view=await me.view()
  assert.equal(view.through,1)
  const events=await api.batch(me.ticket,pair)
  events[0].args.text='修改'
  assert.equal((await api.batch(me.ticket,pair))[0].args.text,'a')
  assert.deepEqual((await me.view()).items.map(e=>e.seq),[1,2,3])
})

test('分段间隔必须有限，暂停期间取消不再提交',async t=>{
  const {api,me}=await scene(t)
  for(const pauseMs of [-1,1.2,1001,'1']){
    await assert.rejects(api.batches(me.ticket,[pair],{pauseMs}).next(),{code:'INVALID'})
  }
  const ctl=new AbortController()
  const stream=api.batches(me.ticket,[pair,[say('c')]],{pauseMs:2,signal:ctl.signal})
  assert.equal((await stream.next()).value.length,2)
  const next=stream.next()
  ctl.abort()
  await assert.rejects(next,{name:'AbortError'})
  assert.equal((await me.view()).through,2)
})

test('尾项派生故障、锁冲突和重开后的断点重试不留半批',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ic-batch-')),path=join(dir,'tmp.db')
  const stores=[]
  let fail=true
  const projection={id:'counts',apply(kv,{append}){
    if(!append)return
    kv.set('n',(kv.get('n')??0)+1)
    if(fail && append.seq===2)throw Error('fail at tail')
  }}
  function open(mode){
    const store=openStore({path,mode,projection,timeout:0})
    stores.push(store)
    return {store,api:openCore({owner:'me',space:'test',store})}
  }
  const {api,store}=open('create')
  const db=new DatabaseSync(path)
  t.after(()=>{db.close();for(const s of stores)s.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})})
  const ticket=await api.issue({actor:'me',role:'owner',writer:'worker',via:'book',allowed:['say','read']})
  const port=await api.connect(ticket)
  await assert.rejects(api.batch(ticket,pair),{code:'STORAGE'})
  assert.equal((await snapshot(port)).through,0)
  assert.equal(store.local(ticket,0,kv=>kv.get('n')),undefined)
  for(const name of ['ic_log','ic_receipt','ic_link','ic_index'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+name).get().n,0)
  fail=false
  db.exec('BEGIN IMMEDIATE')
  await assert.rejects(api.batch(ticket,pair),{code:'BUSY'})
  const waiting=api.batches(ticket,[pair]).next()
  const timer=setTimeout(()=>db.exec('ROLLBACK'),10)
  try{assert.equal((await waiting).value.length,2)}finally{clearTimeout(timer)}
  const prior=await snapshot(port)
  await api.close()
  const other=open('existing')
  assert.deepEqual(await other.api.batch(ticket,pair),prior.items)
  assert.equal(other.store.local(ticket,2,kv=>kv.get('n')),2)
  const read=await other.api.connect(ticket)
  assert.deepEqual(await snapshot(read),prior)
  const last=await other.api.batch(ticket,[...pair,say('c','丙',[{as:'about',id:{at:1}}])])
  assert.equal(last[2].args.links[0].id,last[1].id)
  assert.equal(other.store.local(ticket,3,kv=>kv.get('n')),3)
})
