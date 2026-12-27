import {inquiryURL} from './external.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {openStore} from './sqlite.mjs'
import {snapshot,version as v} from './v04.mjs'
import {platform,studyView,feedbackBridge} from './platform.mjs'
const {collect}=await import(inquiryURL('examples/atlas/export.mjs'))
const {openMemory}=await import(inquiryURL('memory.js'))
const {openLibrary}=await import(inquiryURL('library.js'))

const identity={owner:'student',space:'local'}
function setup(t){
  const homeDir=mkdtempSync(join(tmpdir(),'inquiry-apps-'))
  const store=openStore(join(homeDir,'probe.db'),identity)
  t.after(()=>{store.close();rmSync(homeDir,{recursive:true,force:true})})
  const bind=(role,actor=role,via='chat')=>store.bind({space:'local',role,actor,via,allowed:['say','pin','read','amend','judge']})
  const chat=bind('owner','student'),ai=bind('agent'),host=bind('reader')
  let n=0
  function write(port,op,args){
    const r=port({v,op,args,key:'k'+ ++n})
    assert.ok(r.ok,r.error)
    return r.result.id
  }
  const say=(p,kind,text,links=[])=>write(p,'say',{kind,text,links})
  const source=bind('provider','book.publisher','web')
  const pin=(part,revision='r1')=>write(source,'pin',{resource:'chapter',part,revision,label:part})
  return {homeDir,store,chat,ai,host,say,write,pin,hub:platform()}
}

test('Atlas 实际 collect 保留旧图，问学另提供限定范围的读法，不暴露画像或把同题建议写成旧边',async t=>{
  const {homeDir,chat,ai,host,say,hub,write}=setup(t)
  const m=openMemory({homeDir}),path=m.dbPath
  const question='什么条件允许交换极限？'
  const legacy=m.recordEvent({sessionId:'private-session',kind:'question',question,sourceKind:'he_asked'})
  m.recordEvent({sessionId:'outside',kind:'question',question:'别的会话',sourceKind:'he_asked'})
  m.close()
  function original(){
    const r=openLibrary(path)
    try{return collect(r.graph,{sessionId:'private-session'})}finally{r.close()}
  }
  const before=original()
  assert.deepEqual(before.questions.map(q=>q.id),[legacy.id])
  const q=say(chat,'question',question),other=say(chat,'question','交换次序要什么前提？')
  const secret=say(ai,'guidance','私人画像')
  const relation=say(ai,'sameQuestion','推测在问同一条件',[
    {as:'from',id:q},{as:'to',id:other},{as:'evidence',id:secret}])
  const stop=hub.provide('study',1,studyView(host))
  // Explicit host mapping for this fixture, never a match by question text.
  const atlas=hub.mount('atlas',{study:1},{study:{Q1:q,Q2:other,R1:relation}})
  const mapping=new Map([[legacy.id,'Q1']])
  const overlay=await atlas.api.study()
  assert.equal(overlay.partial,true)
  assert.equal(overlay.items[0].key,mapping.get(before.questions[0].id))
  assert.equal(overlay.items[2].speaker,'agent')
  assert.deepEqual(overlay.items[2].links,[{as:'from',key:'Q1'},{as:'to',key:'Q2'}])
  for(const privateText of [secret,q,other,'私人画像','private-session','别的会话'])assert.ok(!JSON.stringify(overlay).includes(privateText))
  assert.deepEqual(Object.keys(atlas.api),['study'])
  write(ai,'amend',{original:relation,prev:null,change:'withdraw',replacement:null})
  assert.equal((await atlas.api.study()).items.length,2)
  assert.deepEqual(original(),before)
  stop()
  await assert.rejects(atlas.api.study(),/REVOKED/)
})

test('第二读者实际上下文生成，求索共享本人判断。撤销、换版本、错会话和卸载', {
  skip:!process.env.READER_MODULE
},async t=>{
  const {readingContext}=await import(pathToFileURL(resolve(process.env.READER_MODULE)))
  const {store,hub,pin,host,chat,write}=setup(t)
  const targets={claim:pin('claim'),choice:pin('choice')}
  const bridge=feedbackBridge(store,{...identity,via:'reader',destination:'chat-A.reader',targets})
  hub.provide('marks',1,({grant,onClose})=>{onClose(grant.close);return grant.marks})
  const book=hub.mount('reader',{marks:1},{marks:bridge})
  const click={key:'tap1',local:'claim',axis:'understand',value:'yes',prev:null}
  const understood=bridge.gesture(click)
  assert.equal(bridge.gesture(click),understood)
  const negative=bridge.gesture({...click,key:'tap2',local:'choice',axis:'endorse',value:'no'})
  assert.throws(()=>bridge.gesture({...click,key:'outside',local:'secret'}),/NOT_FOUND/)
  assert.equal(book.api.gesture,undefined)
  const marks=await book.api.marks()
  const values=Object.fromEntries(Object.entries(marks).map(([k,axes])=>[k,
    Object.fromEntries(Object.entries(axes).map(([axis,j])=>[axis,{yes:1,no:-1,clear:0}[j.value]]))]))
  const n={question:'这段支持推广吗？',claim:'可推广',quote:'当对象有限',steps:[],anchors:[],deps:[],
    targets:{claim:{label:'解读',text:'可推广'},choice:{label:'选据',text:'当对象有限'}}}
  const context=readingContext({title:'虚构读本',by:'甲'},n,{target:'choice'},values)
  assert.match(context,/解读：理解/)
  assert.match(context,/选据：不认可/)
  assert.match(context,/核查截取范围/)
  assert.deepEqual(store.pending('chat-A.reader').map(e=>e.id),[understood,negative])
  assert.equal(store.pending('chat-B.reader').length,0)
  assert.deepEqual((await snapshot(host)).heads,[understood,negative])
  write(chat,'judge',{target:targets.choice,aspect:null,axis:'endorse',value:'clear',prev:negative})
  assert.equal((await book.api.marks()).choice.endorse.value,'clear')
  assert.throws(()=>bridge.gesture({...click,key:'stale',local:'choice',axis:'endorse',prev:negative}),/STALE/)
  const later=feedbackBridge(store,{...identity,via:'reader',destination:'chat-B.reader',targets:{claim:pin('claim','r2')}})
  assert.deepEqual(await later.marks(),{claim:{}})
  book.close()
  assert.equal(store.pending('chat-A.reader').length,0)
  assert.throws(()=>bridge.gesture(click),/DENIED/)
  await assert.rejects(book.api.marks(),/REVOKED/)
  assert.equal((await snapshot(host)).heads.length,2)
})

test('新项目按版本申请服务，停用后旧句柄及异步结果失效，重挂不复活旧授权',async t=>{
  const {hub,host,chat,say}=setup(t)
  const id=say(chat,'question','下次用什么例子试？')
  const drop=hub.provide('study',1,studyView(host))
  const grant={study:{one:id}}
  assert.throws(()=>hub.mount('practice',{study:2},grant),/UNAVAILABLE/)
  assert.throws(()=>hub.mount('practice',{study:1},{}),/DENIED/)
  const app=hub.mount('practice',{study:1},grant)
  const other=hub.mount('notes',{study:1},{study:{}})
  assert.deepEqual((await other.api.study()).items,[])
  assert.equal((await app.api.study()).items.length,1)
  const old=app.api.study
  const waiting=old()
  drop()
  await assert.rejects(waiting,/REVOKED/)
  await assert.rejects(other.api.study(),/REVOKED/)
  hub.provide('study',1,studyView(host))
  const fresh=hub.mount('practice',{study:1},{study:{}})
  assert.equal((await fresh.api.study()).items.length,0)
  await assert.rejects(old(),/REVOKED/)
})

test('新增服务不改内核。提供者退出只卸载依赖它的消费端',async()=>{
  const h=platform()
  const drop=h.provide('example',1,({grant})=>()=>grant)
  h.provide('independent',1,()=>()=>42)
  const a=h.mount('app-A',{example:1,independent:1},{example:'本地案例',independent:true})
  const b=h.mount('app-B',{independent:1},{independent:true})
  assert.equal(await a.api.example(),'本地案例')
  drop()
  await assert.rejects(a.api.independent(),/REVOKED/)
  assert.equal(await b.api.independent(),42)
})

test('清理回调失败仍撤销同一服务的其他消费端',async()=>{
  const h=platform()
  const drop=h.provide('x',1,({grant,onClose})=>{
    if(grant)onClose(()=>{throw Error('cleanup failed')})
    return ()=>1
  })
  const a=h.mount('a',{x:1},{x:true}),b=h.mount('b',{x:1},{x:false})
  assert.throws(drop,/CLEANUP/)
  await assert.rejects(a.api.x(),/REVOKED/)
  await assert.rejects(b.api.x(),/REVOKED/)
})
