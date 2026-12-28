// Synthetic route benchmark, optionally through the installed DSH WebServer.
// Never touches a live profile or model.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,isAbsolute,dirname} from 'node:path'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {Readable} from 'node:stream'
import {pathToFileURL} from 'node:url'
import {prepareTrial} from 'inquiry-core/compat/trial'
import * as core from 'inquiry-core'

const dir=process.env.INQUIRY_PLUGIN_DIR
const history=Number(process.env.IC_FEEDBACK_HISTORY??0)
const other=Number(process.env.IC_FEEDBACK_OTHERS??0)
assert.ok(Number.isSafeInteger(other)&&other>=0&&other<=5000)
assert.ok(Number.isSafeInteger(history)&&history>=0&&history<=100000)
assert.ok(dir&&isAbsolute(dir))
const load=file=>import(pathToFileURL(join(dir,file)))
const {openMemory}=await load('memory.js')
const {trialLesson}=await load('trial-lesson.js')
const {createActionWrites,createActionRoute}=await load('actions.js')
const homeDir=mkdtempSync(join(tmpdir(),'feedback-'))
const identity={owner:'me',space:'demo'}
const old=openMemory({homeDir})
const http=process.env.IC_FEEDBACK_HTTP==='1'
let manager,current,server
async function serve(peer){
  assert.ok(process.versions.electron,'Run DSH_EXE as Node for the installed-server test')
  const base=join(dirname(process.execPath),'resources','app.asar','node_modules','@deepseek-ai')
  const entry=name=>import(pathToFileURL(join(base,name,'lib','index.js')))
  const {Context}=await entry('cordis')
  const {WebServer}=await entry('dsh-host-webserver')
  const ctx=new Context(),authorization=randomUUID()
  ctx.on('webserver/authorize',request=>request.headers.authorization===authorization
    ?{kind:'allow',peer:{...peer,signal:request.signal}}:{kind:'deny',status:401})
  server=ctx.plugin(WebServer,{host:'127.0.0.1',port:0})
  for(let i=0;i<100&&!ctx.webServer?.port;i++)await delay(20)
  assert.ok(ctx.webServer?.port)
  const url='http://127.0.0.1:'+ctx.webServer.port+'/api/dsh-inquiry/'
  return {
    register:r=>ctx.webServer.register(r),
    get:()=>fetch(url+'action?sessionId=s&messageId=reply',{headers:{authorization}}),
    post:async body=>(await fetch(url+'message',{method:'POST',headers:{authorization,'content-type':'application/json'},
      body:JSON.stringify(body)})).json()
  }
}
try{
  const sessionId='s',messageId='reply'
  old.saveSession(sessionId,{topic:'合成'})
  const q=old.recordEvent({sessionId,kind:'question',question:'如何配方？',quote:'如何配方？',sourceKind:'he_asked'})
  old.recordEvent({sessionId,kind:'answer',answerTo:q.id,result:'展开'})
  old.bindAnswerEventsToMessage(sessionId,messageId,0,[{id:'prompt',text:'如何配方？'}])
  old.setMessageFeedback(sessionId,messageId,'accepted')
  old.addTogether(()=>{
    for(let i=0;i<other;i++){
      const floor=old.maxEventRowId(sessionId)
      const question=old.recordEvent({sessionId,kind:'question',question:'如何复核？',quote:'如何复核？',sourceKind:'he_asked'})
      old.recordEvent({sessionId,kind:'answer',answerTo:question.id,result:'展开'+i})
      old.bindAnswerEventsToMessage(sessionId,'other'+i,floor,[{id:'p'+i,text:'如何复核？'}])
    }
  })
  const trial=await prepareTrial({source:old.dbPath,directory:homeDir,...identity})
  trial.upgrade()
  const peer={principal:{kind:'owner'}}
  const web=http?await serve(peer):null
  manager=await trialLesson({core,trial,...identity,writer:'bench',authorized:()=>true,
    verify:(sid,proof)=>sid===sessionId&&proof.peer?.principal===peer.principal})
  await manager.attach(sessionId)
  current=openMemory(manager.config)
  for(const [version,m,link] of [[6,old],[7,current,manager.config.coreFeedback]]){
    const route=createActionRoute(m,null,link)
    const write=createActionWrites(m,link)[1]
    const remove=web?[web.register(route),web.register(write)]:[]
    const times=[]
    let cold
    const warmup=history+10
    for(let i=0;i<warmup+100;i++){
      const start=performance.now()
      const result=web?await web.get():await route.resource(new Request('http://localhost/api/dsh-inquiry/action?sessionId=s&messageId=reply'),peer)
      const page=await result.json()
      assert.ok(page.ok,page.error)
      const verdict=i%2?'accepted':'rejected'
      assert.equal(page.verdict??page.feedback?.verdict,i%2?'rejected':'accepted')
      const body={sessionId,messageId,verdict,gesture:page.tokens?.['']}
      let response
      if(web)response=await web.post(body)
      else{
        const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{method:'POST',headers:{}})
        await write.handler(req,{writeHead(){},end(bytes){response=JSON.parse(bytes)}},peer)
      }
      assert.ok(response.ok,response.error)
      assert.equal(response.verdict??response.feedback?.verdict,verdict)
      const elapsed=performance.now()-start
      if(i===0)cold=elapsed
      if(i>=warmup)times.push(elapsed)
    }
    times.sort((a,b)=>a-b)
    const start=performance.now()
    if(link){
      const notice=await link.notice(sessionId,'turn',{peer})
      assert.match(notice,/回答 reply/)
      assert.doesNotMatch(notice,/回答 other/)
      assert.equal(await link.notice(sessionId,'turn',{peer}),null)
    }
    const noticeAndRetry=link?performance.now()-start:undefined
    for(const dispose of remove)dispose()
    console.log(JSON.stringify({http,version,history,other,cold,n:times.length,p50ms:times[49],p95ms:times[94],maxms:times.at(-1),noticeAndRetry}))
  }
}finally{
  await server?.dispose()
  current?.close()
  await manager?.close()
  old.close()
  rmSync(homeDir,{recursive:true,force:true,maxRetries:4})
}
