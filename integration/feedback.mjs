// Synthetic route benchmark. No HTTP server, live profile or model.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,isAbsolute} from 'node:path'
import {Readable} from 'node:stream'
import {pathToFileURL} from 'node:url'
import {prepareTrial} from 'inquiry-core/compat/trial'
import * as core from 'inquiry-core'

const dir=process.env.INQUIRY_PLUGIN_DIR
assert.ok(dir&&isAbsolute(dir))
const load=file=>import(pathToFileURL(join(dir,file)))
const {openMemory}=await load('memory.js')
const {trialLesson}=await load('trial-lesson.js')
const {createActionWrites,createActionRoute}=await load('actions.js')
const homeDir=mkdtempSync(join(tmpdir(),'feedback-'))
const identity={owner:'me',space:'demo'}
const old=openMemory({homeDir})
let manager,current
try{
  const sessionId='s',messageId='reply'
  old.saveSession(sessionId,{topic:'合成'})
  const q=old.recordEvent({sessionId,kind:'question',question:'如何配方？',quote:'如何配方？',sourceKind:'he_asked'})
  old.recordEvent({sessionId,kind:'answer',answerTo:q.id,result:'展开'})
  old.bindAnswerEventsToMessage(sessionId,messageId,0,[{id:'prompt',text:'如何配方？'}])
  old.setMessageFeedback(sessionId,messageId,'accepted')
  const trial=await prepareTrial({source:old.dbPath,directory:homeDir,...identity})
  trial.upgrade()
  const peer={principal:{kind:'owner'}}
  manager=await trialLesson({core,trial,...identity,writer:'bench',authorized:()=>true,
    verify:(sid,proof)=>sid===sessionId&&proof.peer===peer})
  await manager.attach(sessionId)
  current=openMemory(manager.config)
  for(const [version,m,link] of [[6,old],[7,current,manager.config.coreFeedback]]){
    const route=createActionRoute(m,null,link)
    const write=createActionWrites(m,link)[1]
    const times=[]
    for(let i=0;i<110;i++){
      const start=performance.now()
      const page=await (await route.resource(new Request('http://localhost/api/dsh-inquiry/action?sessionId=s&messageId=reply'),peer)).json()
      assert.ok(page.ok,page.error)
      const verdict=i%2?'accepted':'rejected'
      assert.equal(page.verdict??page.feedback?.verdict,i%2?'rejected':'accepted')
      const body={sessionId,messageId,verdict,gesture:page.tokens?.['']}
      const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{method:'POST',headers:{}})
      let response
      await write.handler(req,{writeHead(){},end(bytes){response=JSON.parse(bytes)}},peer)
      assert.ok(response.ok,response.error)
      assert.equal(response.verdict??response.feedback?.verdict,verdict)
      if(i>=10)times.push(performance.now()-start)
    }
    times.sort((a,b)=>a-b)
    console.log({version,n:times.length,p50ms:times[49],p95ms:times[94],maxms:times.at(-1)})
  }
}finally{
  current?.close()
  await manager?.close()
  old.close()
  rmSync(homeDir,{recursive:true,force:true,maxRetries:4})
}
