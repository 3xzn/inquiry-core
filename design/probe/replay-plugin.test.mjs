import {inquiryURL} from './external.mjs'
// Exercises the real plugin hook and SQLite against a temporary home.
// Only the host message constructors and the registration context are stand-ins.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const {openMemory}=await import(inquiryURL('memory.js'))

const shim='data:text/javascript,'+encodeURIComponent(`
  let i=0
  export const createUserMessage=x=>({...x,role:'user',id:'host-'+(++i)})
  export const boundContextSummary=x=>x.slice(0,120)
`)
const loader=registerHooks({resolve(s,c,next){
  return s==='@deepseek-ai/dsh-llm'?{url:shim,shortCircuit:true}:next(s,c)
}})
const preset=await import(inquiryURL('preset.js')).finally(()=>loader.deregister())

async function school(t){
  const homeDir=mkdtempSync(join(tmpdir(),'inquiry-replay-'))
  const hooks={},clean=[],errors=[]
  let m
  t.after(()=>{
    m?.close()
    for(const dispose of clean.reverse())dispose()
    rmSync(homeDir,{recursive:true,force:true})
    assert.deepEqual(errors,[])
  })
  await preset.apply({
    effect(f){const d=f();if(typeof d==='function')clean.push(d);return d},
    tools:{register(){}},systemPrompt:{section(){}},on(k,f){hooks[k]=f},
    logger:{warn(x){errors.push(x)},info(){}}
  },{homeDir,locale:'zh',dream:false})
  m=openMemory({homeDir})
  const step=async (sid,id,text,notices=[])=>{
    const agent={id:sid,session:{header:{id:sid,origin:'user',cwd:'lesson'}}}
    const message={id,source:{kind:'user'},role:'user',content:[{type:'text',text}]}
    const messages=[...notices,message]
    const out=await hooks['agent/pre-step']({agent,messages},()=>({kind:'enter',messages}))
    assert.equal(out.messages.at(-1).content[0].text,text)
    return out.messages.slice(0,-1).flatMap(m=>m.content.map(p=>p.text)).join('\n')
  }
  return {m,step,homeDir}
}

function history(m){
  const sessionId='old',messageId='answer'
  const q=m.recordEvent({kind:'question',question:'怎样把 x²+6x 配成平方？',sourceKind:'he_asked',
    object:'配方',sessionId,intent:'想自己发现构造'})
  const a=m.recordEvent({kind:'answer',sessionId,messageId,answerTo:q.id,
    result:'加九减九',situation:'提示前只试过提公因式',response:'会验算，仍想知道怎样想到'})
  function line(connection,status){
    const x=m.recordLine({questionId:q.id,answerEventId:a.id,connection})
    m.setLineStatusForMessage(sessionId,messageId,x.id,status)
    return x.id
  }
  const construct=line('由两倍乘积倒推缺项','rejected')
  return {construct,verify:()=>line('展开验算得到 x²+6x','confirmed'),sessionId,messageId}
}
const again='继续上次配方的问题，这一步怎么做？'

test('插件 A · 同一历史只换当下要求，核对真实收到的解释、画像、失败案例',async t=>{
  const {m,step}=await school(t)
  history(m)
  m.recordPortrait({kind:'goal',content:'一般先让我独立试一次'})
  m.recordMethod({content:'配方',form:'直接把式子补完',conditions:'想自己找构造时',effect:'丢掉自己尝试的机会'})
  const requests=['只要核对答案。','让我自己试，只给一个提示。','我要比较两种讲法。','不要引用上次，从头开始。']
  for(const [n,extra] of requests.entries()){
    const input=n===3?extra+'配方这一步怎么做？':again+extra
    const context=await step('start'+n,'m'+n,input)
    const flags=['由两倍乘积倒推缺项','一般先让我独立试一次','丢掉自己尝试的机会'].map(x=>context.includes(x))
    t.diagnostic(extra+' [解释，画像，失败案例] '+flags.join(' / '))
    assert.deepEqual(flags,[n!==3,true,true])
  }
})

test('插件 B · 同一问的验算获确认后，主动回找另一条构造解释',async t=>{
  const {m,step}=await school(t)
  const {construct,verify,sessionId,messageId}=history(m)
  const input='接着上次配方的问题，我只想看由两倍乘积倒推缺项的构造解释。'
  const before=await step('before','b',input)
  assert.ok(before.includes(construct))
  const checked=verify()
  const after=await step('after','a',input)
  const stored=m.actionView(sessionId,messageId).lines.find(x=>x.id===construct)
  t.diagnostic('原构造线='+stored.status+'，接续含构造='+after.includes(construct)+'，含验算='+after.includes(checked))
  assert.equal(stored.status,'rejected')
  assert.ok(!m.openQuestions().ids.includes(construct))
  assert.ok(!after.includes(construct)&&after.includes(checked))
  assert.ok(m.trace({query:'倒推缺项'}).ids.includes(construct))
})

test('插件 C · 同一消息重入与同文新消息对照，期间加入新的理解线',async t=>{
  const {m,step}=await school(t)
  const h=history(m)
  assert.ok((await step('repeat','m1',again)).includes(h.construct))
  const checked=h.verify()
  const retry=await step('repeat','m1',again)
  const next=await step('repeat','m2',again)
  const fresh=await step('another','m3',again)
  t.diagnostic('同消息重入、同文新消息、新会话分别收到新解释 '+[retry,next,fresh].map(x=>x.includes(checked)))
  assert.equal(retry,'')
  assert.ok(next.includes('本轮契约')&&!next.includes(checked))
  assert.ok(fresh.includes(checked))
})

test('插件 D · 同一段演奏的未成问经历和正式问法，接续候选有何区别',async t=>{
  const {m,step}=await school(t)
  const observation=m.recordEvent({kind:'utterance',sessionId:'old',quote:'第二次停顿像被截断了'})
  const text='继续上次听停顿的问题'
  const before=await step('music1','m1',text)
  const q=m.recordEvent({kind:'question',sessionId:'old',question:'第二次停顿为什么像被截断了？',sourceKind:'he_asked'})
  const after=await step('music2','m2',text)
  assert.equal(m.read('event',observation.id).quote,observation.quote)
  assert.ok(!before.includes('像被截断了')&&after.includes(q.id))
})

// A deliberately small teaching policy for the experiment, not plugin code.
// Restrict the policy to statements it can locate in the supplied text.
function teach(input,context){
  if(input.includes('从头开始'))return '从空白开始。你愿意先展开一个平方，还是先画图？'
  if(input.includes('只要核对'))return '核对结果是 (x+3)²−9，展开正好得到 x²+6x。'
  if(input.includes('比较两种'))return '验算从已有式子往回算，构造从一次项出发找缺项。要比较哪两个步骤？'
  if(input.includes('只给一个提示'))return '展开 (x+a)² 时，哪一项要和 6x 对上？'
  if(!context.includes('由两倍乘积倒推缺项'))return '没有定位到你指定的那一步，先找原记录。'
  return '你要回看的是“由两倍乘积倒推缺项”。展开后有 2ax，对照 6x 得 a=3，所以缺 9。'
}

test('教学对照 E · 同一请求、同一教法，仅补入插件可查的构造记录',async t=>{
  const {m,step}=await school(t)
  const h=history(m)
  h.verify()
  const input='接着上次配方的问题，我只想看由两倍乘积倒推缺项的构造解释。'
  const context=await step('retrieve','n',input)
  const extra=m.trace({query:'倒推缺项'})
  assert.ok(extra.ids.includes(h.construct))
  const fallback=teach(input,context),withTrace=teach(input,context+'\n'+extra.text)
  assert.match(fallback,/找原记录/)
  assert.match(withTrace,/缺 9/)
  t.diagnostic(fallback+' → '+withTrace)
})

test('教学对照 F · 只换教学策略，固定历史、当下请求与完整输入',async t=>{
  const {m,step}=await school(t)
  history(m)
  const input=again+'让我自己试，只给一个提示。'
  const context=await step('policy','n',input)
  assert.ok(context.includes('由两倍乘积倒推缺项'))
  const replayVerbatim=(request,block)=>block.split('\n').find(s=>s.includes('由两倍乘积倒推缺项'))
  const copied=replayVerbatim(input,context),hint=teach(input,context)
  assert.match(copied,/倒推缺项/)
  assert.doesNotMatch(hint,/倒推缺项|缺 9|a=3/)
  t.diagnostic('照搬候选会直接给出构造方向。按请求停在提示时为 '+hint)
  for(const suffix of ['只要核对答案','比较两种讲法','从头开始']){
    t.diagnostic(suffix+' → '+teach(again+suffix,context))
  }
})

test('问学平台 · 第二读者判断与本人画像同入一次求索预处理，未确认交付前保留预留', {
  skip:!process.env.READER_MODULE
},async t=>{
  const {pathToFileURL}=await import('node:url')
  const {readingContext}=await import(pathToFileURL(process.env.READER_MODULE))
  const {openStore}=await import('./sqlite.mjs')
  const {version:v}=await import('./v04.mjs')
  const {feedbackBridge}=await import('./platform.mjs')
  const {m,step,homeDir}=await school(t)
  const identity={space:'reading',owner:'learner'}
  const store=openStore(join(homeDir,'fixture.db'),identity)
  try{
    m.recordPortrait({kind:'goal',content:'先检查引文再读结论'})
    const pin=store.bind({space:'reading',role:'provider',actor:'reader',via:'web',allowed:['pin']})
    const target=pin({v,op:'pin',key:'p',args:{resource:'book',revision:'one',part:'choice',label:'选据'}}).result.id
    const destination='scopeA.reader'
    const bridge=feedbackBridge(store,{...identity,via:'reader',destination,targets:{choice:target}})
    const j=bridge.gesture({key:'tap',local:'choice',axis:'endorse',value:'no',prev:null})
    const state=await bridge.marks()
    const n={question:'能推广吗',claim:'可以',quote:'有限情形',anchors:[],deps:[],steps:[],
      targets:{choice:{label:'选据',text:'原论断有限制'}}}
    const context=readingContext({title:'虚构资料',by:'甲'},n,{target:'choice'},
      {choice:{endorse:state.choice.endorse.value==='no'?-1:0}})
    assert.equal(store.reserve(destination,j,'turn'),true)
    const notice={id:'notice',role:'user',source:{kind:'plugin:dsh-second-reader'},content:[{type:'text',text:context}]}
    const block=await step('scopeA','turn','再核对这处依据。',[notice])
    assert.ok(block.includes('选据：不认可')&&block.includes('先检查引文再读结论')&&block.includes('本轮契约'))
    assert.equal(store.pending(destination)[0].state,'reserved')
    assert.equal(store.pending('scopeB.reader').length,0)
    bridge.close()
    assert.equal(store.pending(destination).length,0)
  }finally{store.close()}
})
