import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,rmSync} from 'node:fs'
import {DatabaseSync,backup} from 'node:sqlite'
import {openCore,snapshot} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'
import {command} from './scene.mjs'

test('只在显式调用时补建索引，失败回滚，副本恢复、重建、遗忘与清库均一致',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ic-idx-'))
  const path=join(dir,'work.db'),copy=join(dir,'copy.db'),stores=[]
  const connect=(file,mode='existing')=>{
    const store=openStore({path:file,mode})
    stores.push(store)
    return {store,api:openCore({store,owner:'me',space:'demo'})}
  }
  const grant={actor:'me',role:'owner',via:'desk',writer:'ui',allowed:['say','read']}
  const page={after:0,through:null,limit:20}
  const base=connect(path,'create')
  await base.api.close()
  const db=new DatabaseSync(path)
  t.after(()=>{for(const s of stores)s.close();db.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})})
  db.exec(`PRAGMA journal_mode=WAL; DROP TRIGGER ic_order_pair; DROP INDEX ic_changes;
    DROP INDEX ic_reverse; CREATE INDEX ic_reverse ON ic_link(ref)`)
  const {store,api}=connect(path)
  const ticket=await api.issue(grant)
  const port=await api.connect(ticket)
  const pair=(from,to)=>['from','to'].map((as,i)=>({as,id:{at:i?to:from}}))
  const commands=[[],[],pair(0,1),pair(1,0)].map((links,i)=>
    command('say',{kind:i<2?'question':'precedes',text:'例'+i,links},'key.'+i))
  const [a,b,c,d]=await api.batch(ticket,commands)
  const has=name=>!!db.prepare('SELECT 1 FROM sqlite_schema WHERE name=?').get(name)
  const before=await snapshot(port)
  assert.equal(has('ic_changes'),false)
  db.exec("CREATE TRIGGER fail_upgrade BEFORE INSERT ON ic_link BEGIN SELECT RAISE(ABORT,'stop'); END")
  assert.throws(()=>store.prepareIndexes(),{code:'STORAGE'})
  assert.equal(has('ic_changes'),false)
  assert.equal(has('ic_order_pair'),false)
  assert.deepEqual(await snapshot(port),before)
  assert.equal((await api.references(ticket,b.id,{...page,after:null})).ids.length,2)
  db.exec('DROP TRIGGER fail_upgrade')
  store.prepareIndexes()
  store.prepareIndexes()
  assert.ok(has('ic_history_actor') && has('ic_changes') && has('ic_order_pair'))
  assert.deepEqual((await api.find(ticket,{actor:'me',via:'desk'},page)).items,before.items)
  assert.deepEqual((await api.select(ticket,[c.id])).statements[0].opposite,[d.id])
  await backup(db,copy)
  const restored=connect(copy)
  restored.store.rebuild()
  const check=await restored.api.connect(ticket)
  assert.deepEqual(await snapshot(check),before)
  assert.deepEqual(await restored.api.batch(ticket,commands),before.items)
  assert.deepEqual((await restored.api.select(ticket,[c.id])).statements[0].opposite,[d.id])
  restored.store.forget(d.id)
  await assert.rejects(restored.api.find(ticket,{},page),{code:'RESET'})
  const next=connect(copy)
  const key=await next.api.issue(grant)
  assert.deepEqual((await next.api.find(key,{writer:'ui'},page)).items,[a,b,c])
  assert.deepEqual((await next.api.select(key,[c.id])).statements[0].opposite,[])
  next.store.reset()
  const fresh=connect(copy)
  const clean=await fresh.api.issue(grant)
  assert.deepEqual((await fresh.api.find(clean,{actor:'me'},page)).items,[])
  assert.deepEqual(await snapshot(port),before)
})
