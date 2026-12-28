import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openCore,snapshot} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'
import {command,ok} from './scene.mjs'

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'ic-storage-')),path=join(root,'store.db')
  const handles=[]
  t.after(()=>{for(const h of handles)h.close();rmSync(root,{recursive:true,force:true,maxRetries:3})})
  function open(mode='existing',owner='me'){
    const store=openStore({path,mode,timeout:10})
    handles.push(store)
    let n=0
    const api=openCore({space:'s',owner,store,clock:()=>10,newId:()=> 'e'+ ++n})
    return {api,store}
  }
  return {path,open}
}
const grant={actor:'me',role:'owner',via:'book',writer:'desk',originAuthority:'reader',allowed:['read','say','judge','amend']}
const say=command('say',{kind:'experience',text:'这里怪',links:[],origin:{authority:'reader',source:'1',revision:'1',part:'a'}},'one')
async function history(api){
  const port=await api.connect(await api.issue(grant))
  const id=ok(await port(say)).id
  const j=ok(await port(command('judge',{target:id,aspect:null,axis:'endorse',prev:null,value:'no'},'two'))).id
  ok(await port(command('say',{kind:'other',text:'若仍反对',links:[{as:'requiresJudgment',id:j}]},'three')))
  ok(await port(command('amend',{original:id,prev:null,change:'withdraw',replacement:null},'four')))
  return port
}
test('内存与持久化逐项等价，重启后丢失回执可重取，同源共引，重建后仍能复核',async t=>{
  const {open}=fixture(t)
  let n=0
  const mem=openCore({space:'s',owner:'me',clock:()=>10,newId:()=> 'e'+ ++n})
  const a=await history(mem)
  const disk=open('create')
  const b=await history(disk.api)
  for(const through of [0,1,2,3,4])assert.deepEqual(await snapshot(a,{through}),await snapshot(b,{through,limit:1}))
  await disk.api.close()
  const {api,store}=open()
  store.rebuild()
  const p=await api.connect(await api.issue(grant))
  assert.deepEqual(await p(say),await a(say))
  const q=await api.connect(await api.issue({...grant,writer:'phone'}))
  assert.deepEqual(await q({...say,key:'duplicate'}),await a(say))
  assert.deepEqual(await snapshot(q),await snapshot(a))
  await mem.close()
})
test('跨连接重建后局部读仍能看到修订和末笔，清空使旧票失效',async t=>{
  const {open}=fixture(t)
  const writer=open('create')
  const port=await history(writer.api)
  const other=open()
  const ticket=await other.api.issue({...grant,writer:'viewer',allowed:['read']})
  const before=await snapshot(port)
  const ids=before.items.map(e=>e.id)
  writer.store.rebuild()
  assert.deepEqual(await other.api.select(ticket,ids),{partial:true,...before})
  writer.store.reset()
  await assert.rejects(other.api.select(ticket,ids),{code:'RESET'})
})

test('持锁与提交末端故障不留下事件、索引或回执，按原键重试',async t=>{
  const {path,open}=fixture(t)
  const {api}=open('create')
  const p=await api.connect(await api.issue(grant))
  const db=new DatabaseSync(path)
  try{
    db.exec('BEGIN IMMEDIATE')
    assert.equal((await p(say)).error,'BUSY')
    db.exec("ROLLBACK;CREATE TRIGGER fault BEFORE INSERT ON ic_receipt BEGIN SELECT RAISE(ABORT,'fault'); END")
    assert.equal((await p(say)).error,'STORAGE')
    for(const name of ['ic_log','ic_index','ic_receipt'])assert.equal(db.prepare('SELECT count(*) n FROM '+name).get().n,0)
    db.exec('DROP TRIGGER fault')
    assert.equal(ok(await p(say)).seq,1)
  }finally{db.close()}
})
test('两连接在新旧索引上读相反先后主张，重建、遗忘和换代不留旧结果',async t=>{
  for(const legacy of [false,true]){
    const {path,open}=fixture(t)
    const created=open('create')
    await created.api.close()
    if(legacy){
      const db=new DatabaseSync(path)
      try{
        db.exec(`DROP TRIGGER ic_order_pair; DROP INDEX ic_changes; DROP INDEX ic_reverse;
          CREATE INDEX ic_reverse ON ic_link(ref);`)
      }finally{db.close()}
    }
    const {api,store}=open()
    const other=open().api
    const ticket=await api.issue(grant)
    const port=await api.connect(ticket)
    let n=0
    async function sayItem(kind,links=[]){
      const reply=await port(command('say',{kind,text:'合成',links},'w'+ ++n))
      return ok(reply).id
    }
    const a=await sayItem('experience'),b=await sayItem('experience')
    const from=(id)=>({as:'from',id})
    const to=(id)=>({as:'to',id})
    const first=await sayItem('precedes',[from(a),to(b)])
    const track=other.track(ticket,[first])
    assert.deepEqual((await track()).statements[0].opposite,[])
    const reverse=await sayItem('precedes',[{as:'about',id:a},to(a),from(b),from(b)])
    const second=await sayItem('precedes',[from(b),to(a)])
    await sayItem('precedes',[from(a),from(b),to(a)])
    const page={after:null,through:null,limit:10}
    assert.deepEqual((await track()).statements[0].opposite,[reverse,second])
    const before=await other.references(ticket,a,page)
    store.rebuild()
    assert.deepEqual(await other.references(ticket,a,page),before)
    assert.deepEqual((await other.select(ticket,[first])).statements[0].opposite,[reverse,second])
    store.forget(reverse)
    await assert.rejects(track(),{code:'RESET'})
    await assert.rejects(other.references(ticket,a,page),{code:'RESET'})
    const fresh=open().api
    const key=await fresh.issue(grant)
    assert.deepEqual((await fresh.select(key,[first])).statements[0].opposite,[second])
    assert.ok(!(await fresh.references(key,a,page)).ids.includes(reverse))
  }
})

test('代次清空使所有已连接端口失效；路径、版本和所有者不可偷换',async t=>{
  const {path,open}=fixture(t)
  assert.throws(()=>open())
  assert.equal(existsSync(path),false)
  const {api,store}=open('create')
  assert.throws(()=>open('create'))
  assert.throws(()=>open('existing','someone'),{code:'DENIED'})
  const ticket=await api.issue(grant)
  const other=open().api
  const p=await other.connect(ticket)
  ok(await p(say))
  store.reset()
  assert.equal((await p(say)).error,'RESET')
  await assert.rejects(api.issue(grant),{code:'RESET'})
  const fresh=open().api
  await assert.rejects(fresh.connect(ticket),{code:'RESET'})
  const reader=await fresh.connect(await fresh.issue(grant))
  assert.equal((await snapshot(reader)).through,0)
  const db=new DatabaseSync(path)
  try{db.exec('PRAGMA user_version=99');assert.throws(()=>open(),{code:'VERSION'})}finally{db.close()}
})
