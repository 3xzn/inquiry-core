import test from 'node:test'
import assert from 'node:assert/strict'
import * as old from './v02.mjs'
import * as current from './v03.mjs'

function lesson(api){
  const bind=api.lab()
  const port=(role,via)=>bind({actor:role,role,via,space:'study',allowed:['say','judge','head','amend','read']})
  const learner=port('owner','chat'),reader=port('owner','book'),teacher=port('agent','chat')
  let i=0
  const command=(op,args,key)=>({v:api.version,op,args,...(key?{key}:{})})
  const write=(p,op,args,key='k'+ ++i)=>{
    const res=p(command(op,args,key))
    assert.ok(res.ok,res.error)
    return res.result.id
  }
  const say=(p,kind,text,refs={},key)=>write(p,'say',{kind,text,
    links:Object.entries(refs).flatMap(([as,ids])=>[ids].flat().map(id=>({as,id})))},key)
  const mark=(target,value,prev=null,axis='understand',aspect=null,p=reader)=>
    write(p,'judge',{target,aspect,axis,value,prev})
  const withdraw=(p,original)=>write(p,'amend',{original,prev:null,change:'withdraw',replacement:null})
  const rows=()=>learner(command('read',{after:0,through:null,limit:100})).result.items
  return {learner,reader,teacher,say,mark,withdraw,rows,command}
}

function audit(api){
  const l=lesson(api),{say,learner,teacher,mark}=l
  const scope=say(learner,'intent','这次想核对第二读者引用的原句')
  const position=say(learner,'experience','这里的例子只讨论有限情形')
  const use=say(teacher,'use','把这句话用在无限情形',{basis:position})
  const j=mark(use,'no',null,'endorse')
  const recalled=say(teacher,'guidance','上次反对过，应展示当时的分歧',{scope,evidence:position,about:j})
  const live=say(teacher,'guidance','若仍持该项异议，先核对适用范围',{scope,evidence:position,requiresJudgment:j})
  const later=say(teacher,'other','依前项建议安排核对',{evidence:live})
  const clear=()=>mark(use,'clear',j,'endorse',null,learner)
  return {...l,j,use,recalled,live,later,clear}
}

function melody(api){
  const l=lesson(api),{say,learner,teacher}=l
  const heard=say(learner,'experience','我听到了“只听低音”的提示')
  const attempt=say(learner,'attempt','我单独辨出了低音的停顿')
  return {...l,heard,attempt,order:(first,who=learner)=>say(who,api===old?'other':'precedes',
    first?'先辨出，后听到提示':'先听到提示，再辨出',
    first?{from:attempt,to:heard}:{from:heard,to:attempt})}
}

test('0.2 基线 · 清空选据异议后，历史引用和以当前勾选为条件的建议仍同样显示',()=>{
  const l=audit(old)
  const show=()=>old.inspect(l.rows()).filter(x=>[l.live,l.recalled].includes(x.id)).map(x=>x.status)
  const before=show()
  assert.deepEqual(before,['suggestion','suggestion'])
  l.clear()
  assert.deepEqual(show(),before)
  assert.equal(l.learner(l.command('head',{target:l.use,aspect:null,axis:'endorse'})).result.args.value,'clear')
})

test('0.2 基线 · 登记顺序固定，颠倒提示与听辨的实际顺序，能保留原话但没有约定读法',()=>{
  const raw=[]
  for(const first of [true,false]){
    const l=melody(old),id=l.order(first)
    raw.push(l.rows().at(-1).args.text)
    assert.equal(old.inspect(l.rows()).find(x=>x.id===id).status,'recorded')
  }
  assert.notEqual(raw[0],raw[1])
})

test('0.2 基线 · 一页里的建议已被下一页撤回。裸数组无法识别缺页',()=>{
  const l=audit(old)
  const n=l.rows().length
  l.withdraw(l.teacher,l.live)
  const find=xs=>old.inspect(xs).find(x=>x.id===l.live).status
  const page=l.learner(l.command('read',{after:0,through:null,limit:n})).result
  assert.notEqual(page.next,null)
  assert.equal(find(page.items),'suggestion')
  assert.equal(find(l.rows()),'historical')
})

const row=(s,id)=>s.statements.find(x=>x.id===id)

test('0.3 授权快照 · 清空异议只影响依靠当前勾选的建议，恢复同值也不复活旧依据',async()=>{
  const l=audit(current)
  const before=await current.snapshot(l.learner)
  assert.equal(row(before,l.live).status,'suggestion')
  l.mark(l.use,'yes',null,'understand')
  assert.equal(row(await current.snapshot(l.reader),l.live).status,'suggestion')
  const c=l.clear()
  const now=await current.snapshot(l.reader,{limit:1})
  assert.ok(now.heads.includes(c))
  assert.deepEqual(row(now,l.live),{id:l.live,status:'review',invalidJudgments:[l.j]})
  assert.equal(row(now,l.later).status,'review')
  assert.equal(row(now,l.recalled).status,'suggestion')
  l.mark(l.use,'no',c,'endorse')
  assert.equal(row(await current.snapshot(l.teacher),l.live).status,'review')
  assert.deepEqual(await current.snapshot(l.reader,{through:before.through,limit:2}),before)
})

test('0.3 条件必须逐项有效，不能用普通说法、清空记录或另一方面替换原勾选',async()=>{
  const l=audit(current)
  const other=l.mark(l.use,'yes',null,'endorse',l.recalled)
  const c=l.clear()
  const claim=l.say(l.teacher,'other','以仍有效的明确操作为条件',{requiresJudgment:[other,l.j,c,l.use]})
  const s=await current.snapshot(l.teacher)
  assert.deepEqual(row(s,claim).invalidJudgments,[l.j,c,l.use])
  assert.equal(row(s,l.live).status,'review')
})

test('0.3 提示前后 · 登记次序不变，反向主张并存，撤回一方后只保留历史',async()=>{
  const l=melody(current)
  const first=l.order(true),second=l.order(false,l.teacher)
  const bad=l.say(l.teacher,'precedes','未说清',{from:l.heard,to:l.heard})
  const s=await current.snapshot(l.learner)
  assert.deepEqual(row(s,first),{id:first,status:'personal-order',opposite:[second]})
  assert.deepEqual(row(s,second),{id:second,status:'proposed-order',opposite:[first]})
  assert.equal(row(s,bad).status,'incomplete-order')
  l.withdraw(l.teacher,second)
  const later=await current.snapshot(l.reader)
  assert.deepEqual(row(later,first).opposite,[])
  assert.equal(row(later,second).status,'historical')
  assert.equal(later.items.some(e=>e.op==='judge'||e.args.kind==='resolution'),false)
})

test('0.3 翻页间撤回只影响下一次快照，不借用实时 head',async()=>{
  const l=audit(current)
  let once=true
  const port=async cmd=>{
    const page=l.learner(cmd)
    if(once){once=false;l.clear()}
    return page
  }
  const past=await current.snapshot(port,{limit:2})
  assert.ok(past.heads.includes(l.j))
  assert.equal(row(past,l.live).status,'suggestion')
  const now=await current.snapshot(l.learner,{limit:1})
  assert.equal(row(now,l.live).status,'review')
  l.withdraw(l.teacher,l.live)
  assert.equal(row(await current.snapshot(l.learner,{limit:1}),l.live).status,'historical')
})

test('0.3 撤权、跨版或游标不前进时不返回半份判断',async()=>{
  const l=audit(current)
  const partial=cmd=>cmd.args.after?{v:'0.3',ok:false,error:'DENIED'}:l.learner(cmd)
  await assert.rejects(current.snapshot(partial,{limit:1}),{code:'DENIED'})
  await assert.rejects(current.snapshot(audit(old).learner),{code:'VERSION'})
  await assert.rejects(current.snapshot(cmd=>{
    const r=l.learner(cmd);r.result.next=0;return r
  },{limit:2}),{code:'INVALID_SNAPSHOT'})
})

test('0.3 与插件 B、C 对照 · 两条解释的判断并存，真重复与同一投递重试分开',async()=>{
  const l=lesson(current)
  const question='怎样把 x²+6x 配成平方？'
  const q=l.say(l.learner,'question',question)
  const line=text=>l.say(l.teacher,'account',text,{responds:q})
  const a=line('由两倍乘积倒推缺项'),b=line('展开验算得到 x²+6x')
  const j1=l.mark(a,'no')
  const again=key=>l.say(l.learner,'experience','继续上次配方的问题，这一步怎么做？',{},key)
  const x=again('m1')
  const j2=l.mark(b,'yes')
  assert.equal(again('m1'),x)
  assert.notEqual(again('m2'),x)
  const s=await current.snapshot(l.reader)
  assert.deepEqual(s.heads,[j1,j2])
  assert.deepEqual(s.items.filter(e=>s.heads.includes(e.id)).map(e=>[e.args.target,e.args.value]),[[a,'no'],[b,'yes']])
})

test('0.3 与插件 D 对照 · 无正式问题的经历也可以直接找回，先后未知时不补联系',async()=>{
  const l=lesson(current)
  const note='第二次停顿像被截断了'
  l.say(l.learner,'experience',note)
  const s=await current.snapshot(l.teacher)
  assert.deepEqual(s.items.map(e=>e.args.text),[note])
  assert.deepEqual(s.statements.map(x=>x.status),['recorded'])
})
