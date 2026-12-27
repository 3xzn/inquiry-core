import {inquiryURL} from './external.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,copyFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
const {openMemory}=await import(inquiryURL('memory.js'))
const {openLibrary,readGraph}=await import(inquiryURL('library.js'))
const {collect}=await import(inquiryURL('examples/atlas/export.mjs'))
import {lab,version as v} from './core.mjs'
import {inspect} from './meaning.mjs'
const layout=readFileSync(new URL('./layout.sql',import.meta.url),'utf8')

test('虚构 v6 库 → 旧图与 Atlas → 在副本模拟版本门槛与只读兼容投影',t=>{
 const homeDir=mkdtempSync(join(tmpdir(),'inquiry-lab-'))
 t.after(()=>rmSync(homeDir,{recursive:true,force:true}))
 const m=openMemory({homeDir})
 const path=m.dbPath
 try{
  const q=m.recordEvent({kind:'question',question:'如何想到？',quote:'如何想到？',sessionId:'s',sourceKind:'he_asked'})
  const a=m.recordEvent({kind:'answer',sessionId:'s',answerTo:q.id,result:'两种解释'})
  const g=m.recordGround({content:'要得到平方差'})
  for(const connection of ['解法甲','解法乙']) m.recordLine({questionId:q.id,answerEventId:a.id,connection,result:'配方',grounds:[g]})
  m.setMessageFeedback('s','m1','accepted');m.setMessageFeedback('s','m1','')
 }finally{m.close()}
 const r=openLibrary(path)
 let before
 try{before=collect(r.graph,{});assert.equal(before.questions[0].lines.length,2);assert.equal(before.grounds.length,1)}
 finally{r.close()}
 const copy=join(homeDir,'trial.db')
 copyFileSync(path,copy)
 const scratch=new DatabaseSync(copy)
 try{
  assert.equal(scratch.prepare('SELECT count(*) n FROM message_feedback').get().n,0)
  scratch.exec('BEGIN IMMEDIATE;'+layout+'PRAGMA user_version=7;ROLLBACK')
  assert.equal(scratch.prepare('PRAGMA user_version').get().user_version,6)
  scratch.exec('BEGIN IMMEDIATE;'+layout+'PRAGMA user_version=7;COMMIT')
  assert.deepEqual(scratch.prepare('PRAGMA foreign_key_check').all(),[])
 }finally{scratch.close()}
 assert.throws(()=>openLibrary(copy),/6/)
 const next=new DatabaseSync(copy,{readOnly:true})
 try{
  assert.deepEqual(collect(x=>readGraph(next,x),{}),before)
 }finally{next.close()}
})

test('草拟表约束隔离不同空间，清空主记录时同步清除回执与待发队列',()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec('PRAGMA foreign_keys=ON;'+layout)
  db.exec(`INSERT INTO ic_log VALUES('a','0.2',1,'x',9,'me','owner','host','say','{}');
           INSERT INTO ic_log VALUES('b','0.3',1,'y',8,'me','owner','host','say','{}');
           INSERT INTO ic_delivery VALUES('a','s','x',NULL,'pending');
           INSERT INTO ic_receipt VALUES('a','me','owner','host','k','{}','x');`)
  assert.throws(()=>db.exec("INSERT INTO ic_link VALUES('a','x',0,'basis','y')"),/FOREIGN KEY/)
  db.exec("DELETE FROM ic_log WHERE space='a'")
  for(const table of ['ic_delivery','ic_receipt'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM ic_log').get().n,1)
 }finally{db.close()}
})

test('可选的真实第二读者旧账本 → 旧状态只作来源，不把导入算作本人当下确认',
 {skip:!process.env.READER_MODULE},async()=>{
 const {ledger}=await import(pathToFileURL(resolve(process.env.READER_MODULE)))
 const old=ledger(':memory:')
 try{
  old.record('s',{item:'r1',target:'claim',axis:'understand',previous:0,choice:1})
  old.record('s',{item:'r1',target:'choice',axis:'endorse',previous:0,choice:-1})
  const m=old.snapshot('s','r1')
  assert.equal(m.claim.understand,1);assert.equal(m.choice.endorse,-1)
  const bind=lab(),actor=bind({role:'agent',actor:'import',space:'a',via:'reader',allowed:['say','judge']})
  assert.equal(actor({v,op:'judge',key:'original',args:{}}).error,'DENIED')
  const historic=actor({v,op:'say',key:'old',args:{kind:'other',text:JSON.stringify(m),links:[]}})
  assert.equal(historic.result.role,'agent')
 }finally{old.close()}
})

test('别的问题有完整解释，本问仍不能被宣布已解开',()=>{
 const say=(id,kind,links=[],role='owner')=>({id,role,actor:role,op:'say',args:{kind,links}})
 const facts=[say('q','question'),say('q2','question'),say('r','reason'),say('answer','account',[
  {as:'responds',id:'q2'},{as:'basis',id:'r'},{as:'result',id:'r'}],'agent'),
  say('report','resolution',[{as:'settles',id:'q'},{as:'by',id:'answer'}])]
 assert.equal(inspect(facts).at(-1).status,'unverified-resolution')
})
test('一段资料不能同时冒充提示、条件及反应构成案例',()=>{
 const single={id:'i',op:'say',role:'owner',args:{kind:'intervention',links:[]}}
 const links=['intervention','condition','response'].map(as=>({as,id:'i'}))
 assert.equal(inspect([single,{...single,id:'c',args:{kind:'case',links}}]).at(-1).status,'incomplete-case')
})
