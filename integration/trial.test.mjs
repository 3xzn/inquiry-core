import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {join,isAbsolute,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {openCore,snapshot} from 'inquiry-core'
import {openGraph,prepareTrial,resumeTrial} from 'inquiry-core/compat/trial'
import {spawnSync} from 'node:child_process'
import {command,ok} from '../test/scene.mjs'

const dir=process.env.INQUIRY_PLUGIN_DIR
assert.ok(dir && isAbsolute(dir))
const load=file=>import(pathToFileURL(join(dir,file)))
const {openMemory}=await load('memory.js')
const {readGraph,openLibrary}=await load('library.js')
const {collect}=await load('examples/atlas/export.mjs')
const identity={space:'trial',owner:'me'}
function sql(path,fn){
  const db=new DatabaseSync(path)
  try{return fn(db)}finally{db.close()}
}
async function fixture(t,initial,seed){
  const directory=mkdtempSync(join(tmpdir(),'ic-copy-'))
  t.after(()=>rmSync(directory,{recursive:true,force:true,maxRetries:4}))
  const m=openMemory({homeDir:directory}),source=m.dbPath
  let line,question
  try{
    m.saveSession('s',{topic:'试验'})
    const q=m.recordEvent({kind:'question',sessionId:'s',question:'怎么想到？',quote:'怎么想到？',sourceKind:'he_asked'})
    question=q.id
    const a=m.recordEvent({kind:'answer',sessionId:'s',answerTo:q.id,result:'倒推'})
    const g=m.recordGround({content:'目标形式',source:'demo/b001-01'})
    line=m.recordLine({questionId:q.id,answerEventId:a.id,connection:'从目标倒推',result:'配方',grounds:[g]}).id
    m.bindAnswerEventsToMessage('s','reply',0,[{id:'prompt',text:'怎么想到？'}])
    if(initial)sql(m.dbPath,db=>db.prepare('UPDATE understandings SET status=? WHERE id=?').run(initial,line))
    m.setLineStatusForMessage('s','reply',line,'confirmed')
    m.setMessageFeedback('s','reply','accepted')
    m.setMessageFeedback('s','unbound','rejected')
  }finally{m.close()}
  if(seed)sql(source,db=>seed(db,question))
  const before=readFileSync(source)
  const trial=await prepareTrial({source,directory,...identity})
  return {...trial,question,source,line,verifySource:()=>assert.deepEqual(readFileSync(source),before)}
}
function view(path){
  const r=openGraph(path,readGraph)
  try{return {graph:r.graph({detail:'full'}),atlas:collect(r.graph,{})}}finally{r.close()}
}

test('迁移事务中进程退出，重启后重试，跨演练和错身份拒绝，旧插件可读恢复库',async t=>{
  const f=await fixture(t)
  const saved=JSON.stringify(f.descriptor)
  const child=spawnSync(process.execPath,['--input-type=module','-e',`
    import {resumeTrial} from '${new URL('../core/compat/trial.js',import.meta.url)}'
    resumeTrial(JSON.parse(process.env.TRIAL)).upgrade({verifyMapping(){process.exit(73)}})
  `],{env:{...process.env,TRIAL:saved},timeout:15000})
  assert.equal(child.status,73,String(child.stderr))
  const resumed=resumeTrial(JSON.parse(saved))
  assert.equal(resumed.upgrade().mapped.length,2)
  assert.throws(()=>resumeTrial({...f.descriptor,run:'other'}).openStore(),{code:'DENIED'})
  assert.throws(()=>resumeTrial({...f.descriptor,owner:'other'}).teaching(),{code:'DENIED'})
  const {restored}=await resumeTrial(JSON.parse(saved)).recover()
  const old=openMemory({homeDir:dirname(restored)})
  try{
    assert.equal(old.dbPath,restored)
    assert.ok(old.feedbackDigest('s','reply'))
  }finally{old.close()}
  assert.deepEqual(view(restored),view(f.source))
  f.verifySource()
})

test('结构完好的备份被改写也拒绝恢复，未升级副本偏离时只保全',async t=>{
  const f=await fixture(t)
  sql(f.path,db=>db.exec("DELETE FROM message_feedback"))
  assert.throws(()=>f.upgrade(),{code:'REVIEW'})
  const recovery=await f.recover()
  assert.equal(recovery.mode,'review-only')
  assert.equal(sql(recovery.preserved,db=>db.prepare('SELECT count(*) n FROM message_feedback').get().n),0)
  const g=await fixture(t)
  g.upgrade()
  sql(g.base,db=>db.exec("DELETE FROM message_feedback"))
  await assert.rejects(g.recover(),{code:'REVIEW'})
  f.verifySource()
  g.verifySource()
})

test('仅发票并撤销也禁止自动回退，重启保留授权变化',async t=>{
  const f=await fixture(t)
  f.upgrade()
  const api=openCore({...identity,store:f.openStore()})
  try{
    const ticket=await api.issue({role:'reader',actor:'reader',via:'test',writer:'test',allowed:['read']})
    await api.revoke(ticket)
  }finally{await api.close()}
  const recovery=await resumeTrial(f.descriptor).recover()
  assert.equal(recovery.mode,'review-only')
  assert.equal(recovery.changed,0)
  assert.equal(recovery.restored,undefined)
})

test('迁移中止整笔回滚，重试保留图和 Atlas，恢复到独立 v6 副本，未知版本拒绝',async t=>{
  const f=await fixture(t)
  const before=view(f.source)
  assert.throws(()=>f.upgrade({verifyMapping:()=>false}),{code:'REVIEW'})
  assert.deepEqual(view(f.path),before)
  const report=f.upgrade()
  assert.deepEqual(report.unresolved.map(x=>x.id),['unbound'])
  assert.equal(report.mapped.length,2)
  assert.deepEqual(view(f.path),before)
  assert.throws(()=>openMemory({homeDir:f.root}))
  assert.throws(()=>openMemory({homeDir:f.root,feedbackOnly:true}))
  assert.throws(()=>openLibrary(f.path))
  const recovered=await f.recover()
  assert.equal(recovered.mode,'restored-copy')
  assert.deepEqual(view(recovered.restored),before)
  sql(f.path,db=>db.exec('PRAGMA user_version=8'))
  assert.throws(()=>openGraph(f.path,readGraph),{code:'VERSION'})
  f.verifySource()
})

test('真实第二读者通过双读入口回查 v6 与 v7，保持问题、理解线与根据',async t=>{
  const f=await fixture(t)
  const {trace}=await import(pathToFileURL(process.env.READER_INQUIRY))
  const read=()=>{
    const r=openGraph(f.path,readGraph)
    try{return trace(r,{question:f.question},ref=>({ref}))}finally{r.close()}
  }
  const before=read()
  assert.equal(before.length,1)
  f.upgrade()
  assert.deepEqual(read(),before)
})

async function mounted(t,f){
  const report=f.upgrade()
  const store=f.openStore()
  const api=openCore({...identity,store})
  const person=await api.connect(await api.issue({actor:'me',role:'owner',via:'host',writer:'a',allowed:['read','judge']}))
  const provider=await api.connect(await api.issue({actor:'legacy.v6',role:'provider',via:'migration',writer:'b',allowed:['pin']}))
  assert.equal((await snapshot(person)).through,0)
  const targets={}
  for(const m of report.mapped)targets[m.kind]=ok(await provider(command('pin',m.reference,m.kind))).id
  const judge=(kind,axis,value,key,prev=null,aspect=null)=>person(command('judge',{target:targets[kind],aspect,axis,value,prev},key))
  return {store,api,person,judge,targets}
}

test('换进程接续凭据重开后历史、反向引用、当前判断与回执一致',async t=>{
  const f=await fixture(t)
  const {api,person,judge,targets}=await mounted(t,f)
  let before,id
  try{
    id=ok(await judge('line','understand','no','vote')).id
    before=await snapshot(person)
  }finally{await api.close()}
  const trial=resumeTrial(JSON.parse(JSON.stringify(f.descriptor)))
  const next=openCore({...identity,store:trial.openStore()})
  try{
    const ticket=await next.issue({actor:'me',role:'owner',via:'host',writer:'a',allowed:['read','judge']})
    const port=await next.connect(ticket)
    const args={target:targets.line,aspect:null,axis:'understand',value:'no',prev:null}
    assert.equal(ok(await port(command('judge',args,'vote'))).id,id)
    assert.deepEqual(await snapshot(port),before)
    assert.deepEqual((await next.references(ticket,targets.line,{after:null,through:null,limit:10})).ids,[id])
    assert.deepEqual((await next.find(ticket,{actor:'me'},{after:0,through:null,limit:10})).items.map(e=>e.id),[id])
  }finally{await next.close()}
  const {preserved}=await trial.recover()
  assert.deepEqual(view(preserved),view(f.path))
  f.verifySource()
})

test('旧值不冒充本人点击，兼容派生和回执同成同败，清空不复活基线，新增后禁降级',async t=>{
  const f=await fixture(t)
  const {api,person,judge,targets}=await mounted(t,f)
  try{
    const status=()=>sql(f.path,db=>[db.prepare('SELECT status FROM understandings').get().status,
      db.prepare("SELECT verdict FROM message_feedback WHERE message_id='reply'").get()?.verdict])
    assert.deepEqual((await snapshot(person)).heads,[])
    ok(await judge('message','endorse','no','selection',null,targets.line))
    assert.deepEqual(status(),['confirmed','accepted'])
    sql(f.path,db=>db.exec("CREATE TRIGGER fail BEFORE INSERT ON ic_receipt BEGIN SELECT RAISE(ABORT,'fail');END"))
    const before=await snapshot(person)
    assert.equal((await judge('message','endorse','no','reject')).error,'STORAGE')
    assert.deepEqual(await snapshot(person),before)
    assert.deepEqual(status(),['confirmed','accepted'])
    sql(f.path,db=>db.exec('DROP TRIGGER fail'))
    const m=ok(await judge('message','endorse','no','reject')).id
    const l=ok(await judge('line','understand','no','reject-line')).id
    assert.deepEqual(status(),['rejected','rejected'])
    ok(await judge('line','understand','clear','clear-line',l))
    ok(await judge('message','endorse','clear','clear',m))
    assert.deepEqual(status(),['proposed',undefined])
    assert.equal(ok(await judge('message','endorse','no','reject')).id,m)
    assert.deepEqual(status(),['proposed',undefined])
  }finally{await api.close()}
  const recovery=await f.recover()
  assert.equal(recovery.mode,'review-only')
  assert.ok(recovery.changed>0 && !recovery.restored)
  f.verifySource()
})

test('同批两项兼容写回，末项回执失败整批恢复，原键重试只写一次',async t=>{
  const f=await fixture(t)
  const {api,person,targets}=await mounted(t,f)
  try{
    const ticket=await api.issue({actor:'me',role:'owner',via:'host',writer:'bulk',allowed:['judge']})
    const commands=['message','line'].map((kind,i)=>command('judge',{target:targets[kind],aspect:null,
      axis:i?'understand':'endorse',value:'no',prev:null},'batch.'+kind))
    const status=()=>sql(f.path,db=>[db.prepare('SELECT status FROM understandings').get().status,
      db.prepare("SELECT verdict FROM message_feedback WHERE message_id='reply'").get().verdict,
      db.prepare('SELECT count(*) n FROM line_feedback').get().n])
    const initial=status(),before=await snapshot(person)
    sql(f.path,db=>db.exec(`CREATE TRIGGER fail_tail BEFORE INSERT ON ic_receipt
      WHEN json_extract(NEW.body,'$.key')='batch.line' BEGIN SELECT RAISE(ABORT,'fail');END`))
    await assert.rejects(api.batch(ticket,commands),{code:'STORAGE'})
    assert.deepEqual(await snapshot(person),before)
    assert.deepEqual(status(),initial)
    sql(f.path,db=>db.exec('DROP TRIGGER fail_tail'))
    const committed=await api.batch(ticket,commands)
    assert.deepEqual(status(),['rejected','rejected',initial[2]+1])
    assert.deepEqual(await api.batch(ticket,commands),committed)
    assert.deepEqual(status(),['rejected','rejected',initial[2]+1])
  }finally{await api.close()}
  f.verifySource()
})

test('基线变化拒绝覆盖。清空失效端口并阻止旧备份自动复活',async t=>{
  const f=await fixture(t)
  const {api,store,person,judge}=await mounted(t,f)
  try{
    sql(f.path,db=>db.exec("UPDATE message_feedback SET verdict='rejected'"))
    assert.equal((await judge('message','endorse','yes','bad')).error,'STALE')
    store.reset()
    await assert.rejects(snapshot(person),{code:'RESET'})
    sql(f.path,db=>{
      for(const {name} of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()){
        if(!['ic_space','ic_trial','sqlite_sequence'].includes(name))
          assert.equal(db.prepare('SELECT count(*) n FROM "'+name+'"').get().n,0,name)
      }
    })
  }finally{await api.close()}
  assert.equal((await f.recover()).mode,'review-only')
  f.verifySource()
})

test('旧线最初为 open 时清空恢复 open，已映射的原件不可单删',async t=>{
  const f=await fixture(t,'open')
  const {store,api,judge,targets}=await mounted(t,f)
  try{
    assert.throws(()=>store.forget(targets.line),{code:'REVIEW'})
    const no=ok(await judge('line','understand','no','n'))
    ok(await judge('line','understand','clear','c',no.id))
    assert.equal(sql(f.path,db=>db.prepare('SELECT status FROM understandings').get().status),'open')
    sql(f.path,db=>db.exec('CREATE TABLE future_cache(data TEXT)'))
    assert.throws(()=>store.reset(),{code:'REVIEW'})
    assert.equal(sql(f.path,db=>db.prepare('SELECT count(*) n FROM ic_log').get().n),4)
  }finally{await api.close()}
})

test('只删没有后续引用的本人说法，同源回执一起删除，旧端口失效，删除后不自动回退',async t=>{
  const f=await fixture(t)
  f.upgrade()
  const store=f.openStore()
  const api=openCore({...identity,store})
  try{
    const p=await api.connect(await api.issue({actor:'me',role:'owner',via:'a',writer:'w',allowed:['say','read'],originAuthority:'host'}))
    const args={kind:'experience',text:'不再保留',links:[],origin:{authority:'host',source:'1',revision:'1',part:'body'}}
    const first=ok(await p(command('say',args,'one')))
    ok(await p(command('say',args,'again')))
    const second=ok(await p(command('say',{kind:'other',text:'提及',links:[{as:'about',id:first.id}]},'two')))
    assert.throws(()=>store.forget(first.id),{code:'REVIEW'})
    store.forget(second.id)
    await assert.rejects(snapshot(p),{code:'RESET'})
  }finally{await api.close()}
  const other=f.openStore()
  const next=openCore({...identity,store:other})
  try{
    const id=sql(f.path,db=>db.prepare('SELECT id FROM ic_log').get().id)
    other.forget(id)
    for(const table of ['ic_receipt','ic_access','ic_index','ic_link','ic_log']){
      assert.equal(sql(f.path,db=>db.prepare('SELECT count(*) n FROM '+table).get().n),0)
    }
  }finally{await next.close()}
  assert.equal((await f.recover()).mode,'review-only')
})

test('在线备份包含尚未检查点写回的 WAL 提交，演练不改原库版本',async t=>{
  const f=await fixture(t)
  const writer=new DatabaseSync(f.source)
  try{
    writer.exec("PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0;UPDATE message_feedback SET verdict='rejected' WHERE message_id='reply'")
    const fresh=await prepareTrial({source:f.source,directory:f.root,...identity})
    const report=fresh.upgrade()
    assert.equal(report.mapped.find(m=>m.kind==='message').status,'rejected')
    assert.equal(writer.prepare('PRAGMA user_version').get().user_version,6)
    assert.equal(writer.prepare("SELECT count(*) n FROM sqlite_schema WHERE name GLOB 'ic_*'").get().n,0)
  }finally{writer.close()}
})

test('第一次就撤回迁入的判断，不伪造一次历史点击，不跨方面',async t=>{
  const f=await fixture(t,'open')
  const {api,judge,person,targets}=await mounted(t,f)
  try{
    assert.equal((await judge('line','endorse','clear','other')).error,'INVALID')
    assert.equal((await judge('message','endorse','clear','part',null,targets.line)).error,'INVALID')
    ok(await judge('message','endorse','clear','m'))
    ok(await judge('line','understand','clear','l'))
    const history=await snapshot(person)
    assert.deepEqual(history.items.filter(e=>e.op==='judge').map(e=>e.args.value),['clear','clear'])
    sql(f.path,db=>{
      assert.equal(db.prepare('SELECT status FROM understandings').get().status,'open')
      assert.equal(db.prepare("SELECT count(*) n FROM message_feedback WHERE message_id='reply'").get().n,0)
    })
    assert.equal((await judge('message','endorse','clear','again')).error,'STALE')
  }finally{await api.close()}
})

test('重构出来的提问保留在旧图，不进入本人发问的兼容写回路径',async t=>{
  const f=await fixture(t,undefined,(db,id)=>db.prepare("UPDATE events SET source_kind='reconstructed' WHERE id=?").run(id))
  const report=f.upgrade()
  assert.ok(report.unresolved.some(row=>row.id===f.line))
  assert.ok(!report.mapped.some(row=>row.id===f.line))
  assert.ok(view(f.path).graph.nodes.some(row=>row.id===f.line))
})

test('尚未评价的回答也可独立指向，没有基线就不能首次撤回',async t=>{
  const f=await fixture(t,undefined,db=>db.exec("DELETE FROM message_feedback WHERE message_id='reply'"))
  const {api,judge,person,targets}=await mounted(t,f)
  try{
    assert.ok(targets.message)
    assert.equal((await judge('message','endorse','clear','empty')).error,'INVALID')
    assert.deepEqual((await snapshot(person)).heads,[])
    const first=ok(await judge('message','endorse','yes','first'))
    assert.equal(sql(f.path,db=>db.prepare("SELECT verdict FROM message_feedback WHERE message_id='reply'").get().verdict),'accepted')
    ok(await judge('message','endorse','clear','undo',first.id))
    assert.equal(sql(f.path,db=>db.prepare("SELECT verdict FROM message_feedback WHERE message_id='reply'").get()),undefined)
  }finally{await api.close()}
})

test('复用编目连接时仍能识别外部版本、结构与身份变化，关闭后拒绝重用',async t=>{
  const f=await fixture(t)
  f.upgrade()
  const teach=f.teaching({reuseConnection:true})
  try{
    assert.equal(teach.catalog('s').mapped.length,2)
    sql(f.path,db=>db.exec('PRAGMA user_version=8'))
    assert.throws(()=>teach.catalog('s'),{code:'VERSION'})
    sql(f.path,db=>db.exec("PRAGMA user_version=7; UPDATE ic_space SET owner='other'"))
    assert.throws(()=>teach.catalog('s'),{code:'RESET'})
    sql(f.path,db=>db.exec("UPDATE ic_space SET owner='me'; ALTER TABLE materials RENAME TO pending"))
    assert.throws(()=>teach.catalog('s'),{code:'VERSION'})
    sql(f.path,db=>db.exec('ALTER TABLE pending RENAME TO materials'))
    assert.equal(teach.catalog('s').mapped.length,2)
  }finally{teach.close()}
  assert.throws(()=>teach.catalog('s'),{code:'RESET'})
})

test('教学会话只读到本次绑定，代次变化后旧教学入口失效',async t=>{
  const f=await fixture(t)
  f.upgrade()
  const teach=f.teaching()
  assert.deepEqual(teach.catalog('wrong').mapped,[])
  assert.deepEqual(teach.catalog('s','other').mapped,[])
  assert.deepEqual(teach.catalog('wrong','reply').mapped,[])
  assert.equal(teach.catalog('s','reply').mapped.length,2)
  assert.deepEqual(teach.catalog('s',undefined,{pinnedOnly:true}).mapped,[])
  assert.throws(()=>teach.catalog('s',''),{code:'INVALID'})
  const rows=teach.catalog('s').mapped
  assert.equal(rows.length,2)
  assert.equal(rows.find(r=>r.kind==='line').parts[0].result,'配方')
  assert.deepEqual(teach.catalog('s').mapped.map(r=>r.reference),rows.map(r=>r.reference))
  const store=f.openStore()
  const api=openCore({...identity,store})
  try{
    store.reset()
    assert.throws(()=>teach.catalog('s'),{code:'RESET'})
  }finally{await api.close()}
  f.verifySource()
})
