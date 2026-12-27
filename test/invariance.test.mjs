import test from 'node:test'
import assert from 'node:assert/strict'
import {snapshot,explanationsFor} from 'inquiry-core'
import {scene,row} from './scene.mjs'

// Compare claims by their role in the scene, never by allocated event numbers.
async function replay(t,variant) {
  let n=0
  const {me,tutor,phone}=await scene(t,{
    clock:()=>variant ? 1000-n : n,
    newId:()=>variant ? 'reverse.'+(1000-++n) : 'a.'+(++n)
  })
  const learner=variant ? phone : me
  const q1=await tutor.say('question','为什么这样读？')
  const q2=await learner.say('difficulty','还是听不出来')
  const basis=await learner.say(variant?'attempt':'experience','先慢放，再重听')
  const connection=await tutor.say('other','比较时值的差异')
  const result=await tutor.say('other','第二次延长')
  const account=await tutor.say('account','解释',{responds:[q1,q2],basis,connection,result})
  const selection=await tutor.say('use','只拿第二遍做依据',{basis})
  const first=()=>learner.judge(account,'understand','yes')
  const second=()=>learner.judge(selection,'endorse','no')
  let u,e
  if (variant) {e=await second();u=await first()} else {u=await first();e=await second()}
  const advice=await tutor.say('guidance','对比两遍',{action:connection,scope:q2,evidence:basis,requiresJudgment:e})
  const application=await tutor.say('application','比较前后两个片段',{occasion:q2,uses:connection})
  const report=await learner.say('resolution','这一处我听出了',{occasion:q2,settles:q2,by:application})
  const clear=await me.judge(selection,'endorse','clear',e)
  const draft=await me.view({limit:variant?1:100})
  return {
    matters:[q1,q2].map(q=>explanationsFor(draft,q).map(x=>x.id===account)),
    missing:row(draft,account).missing,
    matched:row(draft,report).matchedBy.map(id=>id===application),
    heads:draft.heads.map(id=>id===u?'understand':id===clear?'clear':'unexpected'),
    review:row(draft,advice).review.map(id=>id===e),
    order:draft.statements.filter(x=>x.kind==='precedes')
  }
}
test('改变编号、时间、设备、独立操作顺序、旧分类与页长，保留同一项主张和复核范围',async t=>{
  const base=await replay(t,false)
  assert.deepEqual(base,{matters:[[true],[true]],missing:[],matched:[true],
    heads:['understand','clear'],review:[true],order:[]})
  assert.deepEqual(await replay(t,true),base)
})

test('同一条无名材料在不同使用中承担作用，无须预先定义它是什么',async t=>{
  const {me,tutor}=await scene(t)
  const q=await me.say('difficulty','这里怪')
  const material=await me.say('x.sound','一段未命名的听感')
  const use=await tutor.say('application','重听它',{occasion:q,uses:material})
  const takeaway=await me.say('synthesis','把两次发现合起来',{basis:[q,material]})
  const judge=await me.judge(use,'endorse','no')
  const s=await me.view()
  assert.deepEqual(row(s,material).unknown,['x.sound'])
  assert.deepEqual(row(s,use).missing,[])
  assert.deepEqual(row(s,takeaway).missing,[])
  assert.deepEqual(s.heads,[judge])
  assert.deepEqual(s.items.map(e=>e.op),['say','say','say','say','judge'])
})

test('序号允许稀疏。最新上界与末项不一致时拒绝提前结束的页',async t=>{
  const {me}=await scene(t)
  const id=await me.say('experience','第一次')
  await me.say('other','第二次',{about:id})
  const full=await me.view()
  const items=full.items.map((e,i)=>({...e,seq:[2,8][i]}))
  const sparse=async({args})=>{
    const through=args.through??8
    const rest=items.filter(x=>x.seq>args.after && x.seq<=through)
    const part=rest.slice(0,args.limit)
    return {v:'0.6',ok:true,result:{items:part,through,next:rest.length>args.limit?part.at(-1).seq:null}}
  }
  const view=await snapshot(sparse,{limit:1})
  assert.deepEqual(view.statements,full.statements)
  assert.equal((await snapshot(sparse,{through:4})).items.length,1)
  await assert.rejects(snapshot(async cmd=>{
    const r=await sparse(cmd)
    r.result.next=null
    return r
  },{limit:1}),{code:'INVALID_SNAPSHOT'})
})

test('每次更正只沿显式前提传播。长链不依赖递归深度',async t=>{
  const {me}=await scene(t)
  const original=await me.say('other','最初提示')
  let previous=original
  for(let i=0;i<1500;i++) previous=await me.say('other','以后仍用',{dependsOn:previous})
  const mention=await me.say('experience','我记得末次提示',{about:previous})
  await me.withdraw(original)
  const s=await me.view({limit:17})
  assert.equal(s.statements.filter(r=>r.review.length).length,1500)
  assert.deepEqual(row(s,mention).review,[])
  assert.deepEqual(row(s,mention).changed,[previous])
})

test('旧语境不能被按钮清空或材料更正自动改写',async t=>{
  const {me,tutor}=await scene(t)
  const q=await tutor.say('question','是同一首吗？')
  const r=await me.say('resolution','这点我想通了',{settles:q})
  const yes=await me.judge(q,'understand','yes')
  const condition=await tutor.say('other','仍按此理解',{requiresJudgment:yes})
  await tutor.withdraw(q)
  await me.judge(q,'understand','clear',yes)
  const s=await me.view()
  assert.deepEqual(row(s,r).review,[])
  assert.deepEqual(row(s,r).changed,[q])
  assert.deepEqual(row(s,condition).review,[yes])
  assert.equal(row(s,r).historical,false)
})
