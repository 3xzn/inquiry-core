// Characterization only: these 0.5 outputs are NOT acceptance targets for 0.6.
import test from 'node:test'
import assert from 'node:assert/strict'
import {openCore, snapshot, version} from './v05.mjs'

function scene(){
  const space='review',owner='person',bind=openCore({space,owner})
  let key=0
  const port=role=>bind({space,role,actor:role==='owner'?owner:'tutor',
    writer:role,via:'fixture',allowed:['say','read','amend']})
  const me=port('owner'),teacher=port('agent')
  const write=(p,op,args)=>{
    const r=p({v:version,key:String(++key),op,args})
    assert.equal(r.ok,true,r.error)
    return r.result.id
  }
  const say=(p,kind,text,...links)=>write(p,'say',{kind,text,links:links.map(([as,id])=>({as,id}))})
  const withdraw=original=>write(teacher,'amend',{original,prev:null,change:'withdraw',replacement:null})
  async function status(...ids){
    const {statements}=await snapshot(me,{limit:2})
    return ids.map(id=>statements.find(s=>s.id===id).status)
  }
  return {say,me,teacher,status,withdraw}
}

test('0.5 终审 A · 多指明一问会丢掉已指明的一问',async()=>{
  const {say,me,teacher,status}=scene()
  const a=say(me,'question','为什么和不变？'), b=say(me,'question','为什么不必知道每人原数？')
  const reason=say(teacher,'reason','转给对方的数量等于自己少的数量')
  const result=say(teacher,'other','总量不变')
  const explain=(...qs)=>say(teacher,'account','两项变化相消，与原数无关。',
    ['basis',reason],['result',result],...qs.map(q=>['responds',q]))
  assert.deepEqual(await status(explain(a),explain(a,b)),['linked-explanation','unbound-explanation'])
})

test('0.5 终审 B · 亲自认领老师的问法仍不能定位本人的解答报告',async()=>{
  const {say,me,teacher,status}=scene()
  const q=say(teacher,'question','你想问的是怎么想到凑平方吗？')
  const d=say(me,'experience','这正是我卡住的地方。',['about',q])
  const u=say(teacher,'use','从平方的交叉项倒推')
  const report=id=>say(me,'resolution','你说的这个问题我用倒推想通了。',['settles',id],['uses',u])
  assert.deepEqual(await status(report(q),report(d)),['unlinked-report','linked-report'])
})

test('0.5 终审 C · 历史提及和当前前提一起被打回',async()=>{
  const {say,me,teacher,status,withdraw}=scene()
  const a=say(teacher,'other','先用图说明')
  const past=say(me,'experience','当时我看到了这句话。',['about',a])
  const plan=say(teacher,'other','若沿用此法，下一次先画图。',['dependsOn',a])
  withdraw(a)
  assert.deepEqual(await status(past,plan),['review','review'])
})

test('0.5 终审 D · 同一步作为根据时受旧分类限制',async()=>{
  const {say,me,teacher,status}=scene()
  const q=say(me,'question','为什么余数相同？')
  const r=say(me,'attempt','我把差写成了三的倍数。')
  const r2=say(me,'reason','我把差写成了三的倍数。')
  const z=say(teacher,'other','除以三余数相同')
  const answer=id=>say(teacher,'account','差中整组三个消尽。',['responds',q],['basis',id],['result',z])
  assert.deepEqual(await status(answer(r),answer(r2)),['partial-explanation','linked-explanation'])
})

test('0.5 终审 E · 缺内容和结果的课堂片段仍被读成案例描述',async()=>{
  const {say,me,teacher,status}=scene()
  const c=say(me,'intent','只剩两分钟。'),i=say(teacher,'intervention','先演示。')
  const r=say(me,'experience','看到了。')
  const k=say(teacher,'case','短时演示。',['condition',c],['intervention',i],['response',r])
  assert.deepEqual(await status(k),['case-description'])
})

test('0.5 终审 F · 结构齐全不能证明交代了连接',async()=>{
  const {say,me,teacher,status}=scene()
  const q=say(me,'question','为什么成立？'),r=say(teacher,'reason','命题成立')
  const a=say(teacher,'account','略。',['responds',q],['basis',r],['result',r])
  assert.deepEqual(await status(a),['linked-explanation'])
})
