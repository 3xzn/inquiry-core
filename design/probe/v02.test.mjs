import test from 'node:test'
import assert from 'node:assert/strict'
import {lab,version as v,inspect} from './v02.mjs'
import {lab as oldLab} from './core.mjs'
import {inspect as oldInspect} from './meaning.mjs'

function scene(){
  const bind=lab()
  const port=(role,via)=>bind({space:'local',actor:role,role,via,allowed:['say','amend','judge','read','head']})
  const me=port('owner','chat'),ai=port('agent','chat'),book=port('owner','reader')
  let i=0
  const raw=(p,op,args,key)=>p({v,op,args,...(key?{key}:{})})
  function write(p,op,args,key='n'+ ++i){
    const res=raw(p,op,args,key)
    assert.equal(res.ok,true,res.error)
    return res.result.id
  }
  const say=(p,kind,text,refs={},key)=>write(p,'say',{kind,text,
    links:Object.entries(refs).flatMap(([as,ids])=>[ids].flat().map(id=>({as,id})))},key)
  const rows=()=>raw(me,'read',{after:0,through:null,limit:100}).result.items
  const status=id=>inspect(rows()).find(x=>x.id===id).status
  const withdraw=(p,original)=>write(p,'amend',{original,prev:null,change:'withdraw',replacement:null})
  const apply=(occasion,uses)=>say(ai,'application','将旧办法用于这次受阻的一步',{occasion,uses})
  const report=(settles,by)=>say(me,'resolution','这一次是这样想通的',{settles,by})
  return {me,ai,book,raw,write,say,rows,status,withdraw,apply,report}
}

test('0.2 三次同题，重试、同题、继续与重开互不推出',()=>{
  const {say,rows,me,ai,status}=scene()
  const ask=key=>say(me,'question','黎曼猜想如何证明？',{},key)
  const a=ask('a'),b=ask('b'),c=ask('c')
  assert.equal(ask('a'),a)
  assert.deepEqual(inspect(rows()).map(x=>x.status),Array(3).fill('personal-formulation'))
  const ab=say(me,'sameQuestion','问的都是同一个问题',{from:a,to:b})
  const bc=say(me,'sameQuestion','第三次也一样',{from:b,to:c})
  assert.equal(status(ab),'personal-relation')
  assert.equal(status(bc),'personal-relation')
  assert.equal(status(say(ai,'continues','可能仍在同一步受阻',{from:a,to:c})),'proposed-relation')
  assert.equal(rows().length,6)
  assert.equal(rows().some(x=>x.args.kind==='reopens'),false)
})

test('0.2 两处困难共用同一问和解释。一次自述不能借给另一处',()=>{
  const {say,me,ai,status,apply,report}=scene()
  const q=say(me,'question','这一步怎么做？')
  const a=say(me,'difficulty','能不能这样变',{about:q})
  const b=say(me,'difficulty','怎么想到这样变',{about:q})
  const why=say(ai,'reason','等量代换')
  const end=say(ai,'other','变形后的式子')
  const x=say(ai,'account','说明变形及发现路径',{responds:q,basis:why,result:end})
  const u=apply(a,x),w=apply(b,x)
  assert.equal(status(x),'linked-explanation')
  assert.equal(status(report(a,u)),'linked-report')
  assert.equal(status(report(b,x)),'unlinked-report')
  assert.equal(status(report(b,[w,u])),'unlinked-report')
  assert.equal(status(report(b,w)),'linked-report')
  assert.equal(status(say(ai,'resolution','他明白了',{settles:b,by:w})),'attributed-report')
})

test('0.2 先想通才说清。后来拟问不把早先的听感改成本人已提的问题',()=>{
  const {say,me,ai,status,apply,report,rows}=scene()
  const a=say(me,'experience','这里听起来有点怪')
  const b=say(me,'attempt','放慢速度重听')
  const bare=say(me,'resolution','噢，懂了')
  assert.equal(status(bare),'personal-report')
  assert.equal(status(say(me,'resolution','刚才那个停顿我懂了',{settles:a})),'located-report')
  assert.equal(status(report(a,apply(a,b))),'linked-report')
  const q=say(ai,'question','是重拍位置吗？',{evidence:a})
  assert.equal(status(q),'proposed-question')
  assert.equal(status(report(q,apply(q,b))),'unlinked-report')
  assert.equal(rows().filter(e=>e.role==='owner'&&e.args.kind==='question').length,0)
})

test('0.2 改问、接续可以并存。撤回同题归组不撤回独立的用法及本人自述',()=>{
  const {say,me,ai,status,withdraw,report,apply}=scene()
  const a=say(me,'question','添哪一项？'),b=say(me,'question','如何看出目标形式？')
  const pair={from:a,to:b}
  const merge=say(ai,'sameQuestion','我猜两处同题',pair)
  const objection=say(me,'other','你把两个问题混在一起了',{challenges:merge})
  const inference=say(ai,'other','据此推荐重读同一段',{evidence:merge})
  const carry=say(me,'continues','仍在找从何下手的办法',pair)
  const edit=say(me,'reframes','我换个问法',pair)
  const x=say(ai,'account','试着倒推',{responds:a})
  const solved=report(b,apply(b,x))
  withdraw(ai,merge)
  assert.deepEqual([merge,objection,inference,carry,edit,solved].map(status),
    ['historical','recorded','review','personal-relation','personal-relation','linked-report'])
  withdraw(ai,x)
  assert.equal(status(solved),'review')
})

test('0.2 原问前提落空、重开与不想继续都不代替解答报告',()=>{
  const {say,me,rows,status}=scene()
  const a=say(me,'question','为什么这里有唯一解？')
  const b=say(me,'attempt','找到了第二个解',{challenges:a})
  const c=say(me,'difficulty','刚才的第二个解不在定义域里')
  const r=say(me,'reopens','再查一下唯一性',{from:a,to:c,evidence:b})
  say(me,'intent','现在先停')
  assert.equal(status(r),'personal-relation')
  assert.equal(rows().some(e=>e.args.kind==='resolution'),false)
})

test('0.2 缺项、双重端点、自指及混入无关根据均不构成完整关联',()=>{
  const {say,me,ai,status,apply,report}=scene()
  const a=say(me,'experience','甲'),b=say(me,'question','乙？')
  const x=say(ai,'reason','丙')
  for(const refs of [{from:a},{from:a,to:a},{from:[a,b],to:b}]){
    assert.equal(status(say(ai,'continues','不明',refs)),'incomplete-relation')
  }
  const bad=apply(a,[x,b])
  assert.equal(status(bad),'incomplete-application')
  assert.equal(status(report(a,bad)),'unlinked-report')
  assert.equal(status(apply([a,b],x)),'incomplete-application')
  assert.equal(status(say(ai,'account','同时答两个问题',{responds:[a,b],basis:x,result:x})),'unbound-explanation')
  assert.equal(status(say(ai,'account','有无关材料',{responds:b,basis:[x,a],result:x})),'partial-explanation')
})

test('0.2 第二读者对归组本身表示异议，求索可读，和理解原文互不覆盖',()=>{
  const {book,ai,me,say,write,raw,status}=scene()
  const a=say(book,'experience','第一处'),b=say(me,'experience','另一处')
  const m=say(ai,'sameQuestion','我认为两处相同',{from:a,to:b})
  const slot=(target,axis)=>({target,axis,aspect:null})
  const u=slot(a,'understand'),d=slot(m,'endorse')
  write(book,'judge',{...u,value:'yes',prev:null})
  const j=write(book,'judge',{...d,value:'no',prev:null})
  assert.equal(raw(me,'head',d).result.id,j)
  write(me,'judge',{...d,value:'clear',prev:j})
  assert.equal(raw(book,'head',u).result.args.value,'yes')
  assert.equal(raw(book,'head',d).result.args.value,'clear')
  assert.equal(status(m),'proposed-relation')
})

test('0.2 新旧协议与快照隔离，拒绝把旧标签默认为新联系',()=>{
  const {me,say,rows}=scene()
  const args={kind:'question',text:'如何？',links:[]}
  const old=oldLab()({space:'s',actor:'u',role:'owner',via:'chat',allowed:['say']})
  const cmd={v:'0.1',op:'say',key:'one',args}
  const event=old(cmd).result
  assert.equal(me(cmd).error,'VERSION')
  assert.equal(old({...cmd,v}).error,'VERSION')
  assert.equal(oldInspect([event])[0].status,'asked')
  say(me,'question',args.text)
  assert.throws(()=>inspect([event,...rows()]),/VERSION/)
  assert.throws(()=>oldInspect(rows()),/VERSION/)
})

test('0.2 本人一句话说明重听如何解开困难，不伪造问句、另一次应用或教师归因',()=>{
  const {me,say,status,rows,apply}=scene()
  const d=say(me,'difficulty','我听不出哪一拍提前了')
  const a=say(me,'attempt','把鼓点和人声分开听')
  const r=say(me,'resolution','分开听我才听出人声早了半拍',{settles:d,uses:a})
  assert.equal(status(r),'linked-report')
  assert.deepEqual(rows().map(e=>e.args.kind),['difficulty','attempt','resolution'])
  assert.equal(status(say(me,'resolution','多指了一项',{settles:d,uses:a,by:apply(d,a)})),'unlinked-report')
  assert.equal(status(say(me,'resolution','没有定位',{uses:a})),'unlinked-report')
})

test('0.2 上次以为想通，今天发现漏洞。重开不倒写昨日的自述',()=>{
  const {me,say,status,rows}=scene()
  const d=say(me,'difficulty','这一步为何保号？')
  const r=say(me,'reason','我把乘数当成了正数')
  const old=say(me,'resolution','用这个正数乘上去就行了',{settles:d,uses:r})
  const now=say(me,'attempt','试了负值，方向反了',{challenges:r})
  say(me,'reopens','得重新检查符号',{from:d,to:now})
  assert.equal(status(old),'linked-report')
  assert.equal(rows().filter(e=>e.args.kind==='resolution').length,1)
  assert.equal(rows().some(e=>e.op==='judge'||e.op==='amend'),false)
})

test('0.2 推荐一种曾经失败的教法也能通过结构检查，当前意向另有来路',()=>{
  const {me,ai,say,status,rows}=scene()
  const c=say(me,'intent','练习自己发现解法')
  const i=say(ai,'intervention','直接演示全题')
  const r=say(me,'experience','我失去了自己试的机会')
  const failed=say(ai,'case','演示妨碍了尝试',{condition:c,intervention:i,response:r})
  const advice=say(ai,'guidance','下次仍先演示',{scope:c,evidence:failed})
  const now=say(me,'guidance','今天别演示，请让我自己试',{scope:c})
  assert.deepEqual([failed,advice,now].map(status),['case-description','suggestion','personal-request'])
  assert.equal(rows().some(x=>x.op==='judge'),false)
})

test('0.2 一个材料有两种用途。理解推理、反对选据不产生解答报告或归组',()=>{
  const {me,ai,book,say,write,raw,rows}=scene()
  const a=say(ai,'reason','作者在这里举了一个反例')
  const u=say(ai,'use','选来反驳一般结论',{basis:a})
  const other=say(ai,'use','选来交代写作背景',{basis:a})
  const x=say(ai,'account','我如何从这一段读出作者的主张',{basis:u})
  for(const [target,axis,value] of [[x,'understand','yes'],[u,'endorse','no']]){
    write(book,'judge',{target,axis,value,aspect:null,prev:null})
    assert.equal(raw(me,'head',{target,axis,aspect:null}).result.args.value,value)
  }
  for(const target of [a,other,x])assert.equal(raw(me,'head',{target,axis:'endorse',aspect:null}).result,null)
  assert.equal(rows().some(e=>['question','resolution','sameQuestion'].includes(e.args.kind)),false)
})
