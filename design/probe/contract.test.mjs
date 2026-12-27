import test from 'node:test'
import assert from 'node:assert/strict'
import {lab,version as v} from './core.mjs'
import {inspect} from './meaning.mjs'

const request=(op,args,key)=>({v,op,args,...(key?{key}:{})})
function ok(r){assert.equal(r.ok,true,r.error);return r.result}
function fails(r,code){assert.equal(r.ok,false);assert.equal(r.error,code)}
const grant=(role,via=role,space='book',active)=>({role,actor:role,via,space,active,allowed:['say','pin','judge','head','amend','read']})
const page=(port,after=0,through=null,limit=100)=>ok(port(request('read',{after,through,limit})))
let counter=0
const record=(p,kind,text,links={})=>ok(p(request('say',{kind,text,links:Object.entries(links).map(([as,id])=>({as,id}))},'s'+ ++counter))).id
const pin=(part,revision='r1')=>request('pin',{resource:'item8',revision,part,label:'同一段话'},'p'+ ++counter)
const slot=(target,aspect=null,axis='understand')=>({target,aspect,axis})
const judge=(s,value='yes',prev=null,key='j'+ ++counter)=>request('judge',{...s,value,prev},key)
const head=(port,s)=>ok(port(request('head',s)))

test('第二读者两项判断无需提问，求索同人可接续，其他场合与版本分离',()=>{
 const b=lab(),source=b(grant('provider')),reader=b(grant('owner','reader')),chat=b(grant('owner','chat'))
 const claim=ok(source(pin('claim'))),use=ok(source(pin('choice')))
 assert.equal(ok(source(pin('claim'))).id,claim.id)
 const s=slot(claim.id),t=slot(use.id,null,'endorse')
 ok(reader(judge(s)));ok(reader(judge(t,'no')))
 assert.equal(head(chat,s).args.value,'yes')
 assert.equal(head(chat,t).args.value,'no')
 assert.equal(head(chat,slot(claim.id,null,'endorse')),null)
 assert.equal(head(chat,slot(ok(source(pin('claim','r2'))).id)),null)
 assert.equal(inspect(page(chat).items).length,0)
})
test('同一行可同时理解验算、不理解构造，误触撤回不改另一项',()=>{
 const b=lab(),user=b(grant('owner')),line=ok(b(grant('provider'))(pin('line'))).id
 const a=slot(line,record(user,'intent','核验等式')),c=slot(line,record(user,'intent','发现路径'))
 const first=ok(user(judge(a)));ok(user(judge(c,'no')))
 ok(user(judge(a,'clear',first.id)))
 assert.equal(head(user,a).args.value,'clear')
 assert.equal(head(user,c).args.value,'no')
})
test('去重先于旧值检查，乱序与同键异文拒绝，清空不能造成旧值复现',()=>{
 const b=lab(),p=b(grant('owner')),s=slot(record(p,'experience','这里'))
 const q=judge(s),one=ok(p(q)),two=ok(p(judge(s,'clear',one.id)))
 assert.deepEqual(ok(p(q)),one)
 fails(p(judge(s,'no',null,q.key)),'KEY_REUSED')
 fails(p(judge(s)),'STALE')
 assert.equal(head(p,s).id,two.id)
 assert.equal(page(p).items.length,3)
})
test('拒绝伪造本人、越界引用、未授权读取和未知协议版本',()=>{
 const b=lab(),owner=b(grant('owner')),agent=b(grant('agent')),other=b(grant('owner','chat','other'))
 const s=slot(record(owner,'experience','这一处'))
 fails(agent(judge(s)),'DENIED')
 fails(other(judge(s)),'NOT_FOUND')
 fails(owner({...judge(s),actor:'owner'}),'INVALID')
 fails(owner({...judge(s),v:'1'}),'VERSION')
 let active=true
 const port=b(grant('owner','owner','book',()=>active)),q=judge(s)
 ok(port(q));active=false
 fails(port(q),'DENIED')
 fails(port(request('read',{after:0,through:null,limit:1})),'DENIED')
 fails(b(grant('reader'))(judge(s)),'DENIED')
})
test('固定上界翻页，不把并发写入混入旧快照',()=>{
 const p=lab()(grant('owner'))
 record(p,'attempt','第一遍');record(p,'attempt','第二遍')
 const first=page(p,0,null,1)
 record(p,'attempt','另一活动')
 const end=page(p,first.next,first.through)
 assert.equal(end.next,null);assert.equal(end.items.length,1)
 assert.equal(page(p,end.through).items.length,1)
})
test('删去长期要求，案例依然成立。替换说话人，不能推出本人自述',()=>{
 const b=lab(),owner=b(grant('owner')),agent=b(grant('agent'))
 const state=id=>inspect(page(owner).items).find(r=>r.id===id).status
 const scope=record(owner,'intent','自己发现构造')
 const q=record(owner,'question','为何要添这一项？')
 const other=record(agent,'question','可能想问什么？')
 assert.equal(state(q),'asked');assert.equal(state(other),'proposed-question')
 const i=record(agent,'intervention','目标是什么形式？')
 const reason=record(owner,'reason','希望凑成平方差')
 const effort=record(owner,'attempt','回头配了这一项')
 const explanation=record(owner,'account','由目标倒推所缺项',{responds:q,basis:reason,result:effort})
 assert.equal(state(explanation),'linked-explanation')
 assert.equal(state(record(agent,'account','完整证明',{basis:reason,result:effort})),'unbound-explanation')
 const response=record(owner,'resolution','这次想通了',{settles:q,by:explanation})
 assert.equal(state(response),'self-reported-resolution')
 assert.equal(state(record(agent,'resolution','他应该懂了',{settles:q,by:explanation})),'unverified-resolution')
 assert.equal(state(record(agent,'case','只知道有提示',{condition:scope,intervention:i})),'incomplete-case')
 assert.equal(state(record(agent,'case','提示后本人报告想通',{condition:scope,intervention:i,response})),'case-description')
 assert.ok(!inspect(page(owner).items).some(x=>x.status==='personal-request'))
 const g=record(owner,'guidance','以后练构造时先问目标',{scope})
 assert.equal(state(g),'personal-request')
 ok(owner(request('amend',{original:g,prev:null,change:'withdraw',replacement:null},'withdraw')))
 assert.equal(state(g),'historical');assert.equal(state(response),'self-reported-resolution')
})
test('更正来路保留历史，相关解释待核，不生成相反态度',()=>{
 const b=lab(),p=b(grant('owner')),ai=b(grant('agent'))
 const q=record(p,'question','这一步？'), next=record(p,'experience','当时我在指出错误')
 const path=record(ai,'account','解读',{responds:q})
 const revise=request('amend',{original:q,change:'replace',replacement:next,prev:null},'rev')
 fails(ai(revise),'DENIED');ok(p(revise))
 const s=inspect(page(p).items)
 assert.equal(s.find(x=>x.id===path).status,'review')
 assert.equal(head(p,slot(q)),null)
 fails(p(judge(slot(q))),'REVIEW')
})

test('对一次判断的异议不撤销原判断，同材料的两次用法互相独立',()=>{
 const b=lab(),p=b(grant('owner')),ai=b(grant('agent'))
 const g=record(ai,'reason','甲'),use=()=>record(ai,'use','用于丙',{basis:g})
 const a=use(),other=use()
 const s=slot(a,null,'endorse'),first=ok(p(judge(s,'no')))
 ok(p(judge(slot(first.id,null,'endorse'),'no')))
 assert.equal(head(p,s).id,first.id)
 assert.equal(head(p,slot(other,null,'endorse')),null)
 assert.equal(head(p,slot(g,null,'endorse')),null)
})

test('跨问复用先明确新用法。来源撤回后沿推断路径提示复核',()=>{
 const b=lab(),p=b(grant('owner')),a=b(grant('agent'))
 const q1=record(p,'question','怎样想到？'),q2=record(p,'question','怎样验算？')
 const original=record(a,'account','这是验算方法',{responds:q2})
 const apply=record(p,'account','倒过来想得到构造',{responds:q1,basis:original})
 const s=record(p,'resolution','解开了构造问题',{settles:q1,by:apply})
 const status=()=>inspect(page(p).items).find(e=>e.id===s).status
 assert.equal(status(),'self-reported-resolution')
 ok(a(request('amend',{original,prev:null,change:'withdraw',replacement:null},'edit')))
 assert.equal(status(),'review')
})
