// 仅使用合成记录。两个端口共用一次内存会话。
import {openCore,snapshot,version,explanationsFor} from 'inquiry-core'

const core=await openCore({space:'demo',owner:'reader'})
let n=0
async function client(via,role,actor,allowed) {
  const ticket=await core.issue({actor,role,via,writer:via,allowed})
  const port=await core.connect(ticket)
  async function write(op,args) {
    const reply=await port({v:version,op,key:'demo.'+(++n),args})
    if (!reply.ok) throw Error(reply.error)
    return reply.result.id
  }
  return {port,
    say:(kind,text,links=[])=>write('say',{kind,text,links}),
    judge:(target,axis,value,prev=null)=>write('judge',{target,aspect:null,axis,value,prev})}
}

try {
  const reader=await client('book','owner','reader',['judge','say'])
  const inquiry=await client('lesson','owner','reader',['judge','read'])
  const tutor=await client('lesson','agent','teacher',['say'])
  const q1=await tutor.say('question','人物为何离开？')
  const q2=await tutor.say('question','哪句话交代了时间？')
  const s=await tutor.say('use','只选了结尾一句')
  const a=await tutor.say('account','从这句同时推断时间和动机',[
    {as:'responds',id:q1},{as:'responds',id:q2},{as:'basis',id:s}])
  await reader.say('resolution','时间这一问我想通了',[{as:'settles',id:q2}])
  await reader.judge(a,'understand','yes')
  const no=await reader.judge(s,'endorse','no')
  const action=await tutor.say('intervention','先重看上文')
  const suggestion=await tutor.say('guidance','如果仍反对选据，先重看上文',[
    {as:'action',id:action},{as:'requiresJudgment',id:no},{as:'scope',id:q1},{as:'evidence',id:no}])
  const before=await snapshot(inquiry.port)
  await inquiry.judge(s,'endorse','clear',no)
  const after=await snapshot(inquiry.port)
  console.log('两问引用同一份解释',explanationsFor(after,q1)[0].id===explanationsFor(after,q2)[0].id)
  const resolved=after.items.filter(e=>e.role==='owner' && e.args.kind==='resolution')
    .flatMap(e=>e.args.links.filter(l=>l.as==='settles').map(l=>l.id))
  console.log('本人报告解开的所问',after.items.filter(e=>resolved.includes(e.id)).map(e=>e.args.text))
  for(const [label,view] of [['清空之前',before],['清空之后',after]]) {
    const decisions=view.heads.map(id=>view.items.find(e=>e.id===id).args)
    const row=view.statements.find(x=>x.id===suggestion)
    console.log(label,'理解解读',decisions.some(x=>x.target===a&&x.value==='yes'),
      '反对选据',decisions.some(x=>x.target===s&&x.value==='no'),'建议需复核',row.review.length>0)
  }
} finally {await core.close()}
