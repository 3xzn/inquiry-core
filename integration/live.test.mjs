import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {isAbsolute,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {migrateLive,openLive,recoverLive} from 'inquiry-core/compat/live'

const dir=process.env.INQUIRY_PLUGIN_DIR
assert.ok(dir&&isAbsolute(dir))
const load=file=>import(pathToFileURL(join(dir,file)))
const {openMemory,SCHEMA:schema}=await load('memory.js')
const {openLibrary}=await load('library.js')
const {collect}=await load('examples/atlas/export.mjs')
function temp(t){
  const root=mkdtempSync(join(tmpdir(),'ic-live-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  return root
}
test('v7 preserves the v6 Atlas graph and detects changed backups',async t=>{
  const homeDir=temp(t)
  const m=openMemory({homeDir})
  const source=m.dbPath
  try{
    m.saveSession('s',{topic:'展开'})
    const q=m.recordEvent({sessionId:'s',kind:'question',question:'如何展开？',quote:'如何展开？',sourceKind:'he_asked'})
    const a=m.recordEvent({sessionId:'s',kind:'answer',answerTo:q.id,result:'分配律',messageId:'a'})
    const g=m.recordGround({content:'完全平方'})
    m.recordLine({questionId:q.id,answerEventId:a.id,grounds:[g],connection:'复核',result:'展开'})
    m.setMessageFeedback('s','a','accepted')
  }finally{m.close()}
  const atlas=path=>{
    const reader=openLibrary(path)
    try{return collect(reader.graph,{})}finally{reader.close()}
  }
  const r=await migrateLive({source,directory:join(homeDir,'candidate')})
  assert.equal(r.report.mapped.length,2)
  assert.deepEqual(atlas(r.path),atlas(source))
  const bytes=readFileSync(r.base)
  bytes[bytes.length-1]^=1
  writeFileSync(r.base,bytes)
  await assert.rejects(recoverLive({...r,directory:join(homeDir,'recover')}),/REVIEW/)
})
test('missing guard rejects reopen and a reset invalidates old writers',t=>{
  const homeDir=temp(t),path=join(homeDir,'learn.db')
  const live=openLive({path,schema})
  const writer=openMemory({homeDir,coreTrial:live.teaching()})
  const store=live.openStore()
  try{
    store.bind(live)
    store.reset()
    assert.throws(()=>writer.recordPortrait({kind:'goal',content:'不能写入'}),/RESET/)
  }finally{store.close();writer.close();live.close()}
  const db=new DatabaseSync(path)
  try{db.exec('DROP TRIGGER ic_guard_events_INSERT')}finally{db.close()}
  assert.throws(()=>openLive({path,schema}),/VERSION/)
})
