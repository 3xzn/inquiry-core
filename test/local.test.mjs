import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openCore,snapshot} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'
import {command,ok} from './scene.mjs'

test('本地派生项与主记录同事务，旧回执不重复派生，授权及游标不能过期复用',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ic-local-')),path=join(dir,'db')
  const handles=[]
  t.after(()=>{for(const h of handles)h.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})})
  let fail=true
  const projection={id:'fixture.1',apply(kv,{append}){
    if(!append)return
    kv.set('count',(kv.get('count')??0)+1)
    if(fail)throw Error('rollback')
  }}
  const open=(mode='existing',extra={projection})=>{
    const store=openStore({path,mode,...extra})
    handles.push(store)
    return {store,api:openCore({store,space:'example',owner:'me'})}
  }
  const {store,api}=open('create')
  const grant={actor:'me',via:'a',writer:'b',role:'owner',allowed:['read','say']}
  const ticket=await api.issue(grant)
  store.local(ticket,0,kv=>{
    for(const k of ['notice','notice.','notice.甲','notice.🌱','notice/','其他.甲'])kv.set(k,k)
    assert.deepEqual(kv.entries('notice.').map(([key])=>key),['notice.','notice.甲','notice.🌱'])
    assert.deepEqual(kv.entries('其他.'),[['其他.甲','其他.甲']])
  })
  const old=new DatabaseSync(path)
  try{
    assert.throws(()=>old.exec('DELETE FROM ic_access'),/ic_projection_id/)
    assert.throws(()=>old.exec('UPDATE ic_space SET epoch=epoch'),/ic_projection_id/)
  }finally{old.close()}
  const p=await api.connect(ticket)
  const c=command('say',{kind:'other',text:'test',links:[]},'k')
  assert.equal((await p(c)).error,'STORAGE')
  assert.equal((await snapshot(p)).through,0)
  assert.equal(store.local(ticket,0,kv=>kv.get('count')),undefined)
  fail=false
  assert.equal(ok(await p(c)).id,ok(await p(c)).id)
  assert.throws(()=>open('existing',{}),{code:'VERSION'})
  assert.throws(()=>open('existing',{projection:{...projection,id:'other'}}),{code:'VERSION'})
  const other=open()
  assert.throws(()=>other.store.local(ticket,0,()=>{}),{code:'STALE'})
  let leaked
  assert.equal(other.store.local(ticket,1,kv=>{leaked=kv;return kv.get('count')}),1)
  assert.throws(()=>leaked.get('count'),{code:'DENIED'})
  await api.revoke(ticket)
  assert.throws(()=>other.store.local(ticket,1,()=>{}),{code:'RESET'})
  store.reset()
  const fresh=open()
  assert.deepEqual(fresh.store.local(await fresh.api.issue(grant),0,kv=>kv.entries('c')),[])
})
