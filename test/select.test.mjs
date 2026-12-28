import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scene} from './scene.mjs'
import {memoryStore} from '../core/service/memory.js'

async function compare({me,api},ids){
  const full=await me.view()
  const part=await api.select(me.ticket,ids)
  const selected=e=>ids.includes(e.id)
  assert.deepEqual(part,{partial:true,through:full.through,items:full.items.filter(selected),
    statements:full.statements.filter(selected),heads:full.heads.filter(id=>ids.includes(id))})
  return part
}

test('局部读取只返回所选项，仍按完整历史复核判断、方面及多层依赖',async t=>{
  const s=await scene(t)
  const {me,phone,tutor,source}=s
  const pin=await source.write('pin',{resource:'book',revision:'1',part:'p1',label:'原文'})
  const q=await me.say('question','为什么？')
  const other=await me.say('question','为什么？')
  const use=await tutor.say('use','选取一段',{about:pin})
  const a=await tutor.say('account','解释',{responds:[q,other],basis:use})
  const choice=await me.judge(a,'endorse','no',null,use)
  const yes=await me.judge(a,'understand','yes')
  const note=await tutor.say('other','重读前文',{requiresJudgment:choice})
  const next=await tutor.say('x.follow','再看一次',{dependsOn:note})
  const end=await me.say('attempt','尝试',{about:next})
  const ids=[end,q,next,q,yes]
  await compare(s,ids)
  const clear=await phone.judge(a,'endorse','clear',choice,use)
  await compare(s,ids)
  await compare(s,[choice,note,clear,next])
  const again=await me.judge(a,'endorse','no',clear,use)
  const updated=await tutor.say('other','检查上下文',{requiresJudgment:again})
  await compare(s,[updated,note])
  const replacement=await tutor.say('use','改用另一段')
  const amend=await tutor.write('amend',{original:use,prev:null,change:'replace',replacement})
  await compare(s,[updated,again,use,a,yes,amend])
  await tutor.withdraw(use,amend)
  await compare(s,[updated,again,use,a,yes,amend])
})

test('同一快照的相反先后主张、重复端点、应用与解答匹配',async t=>{
  const s=await scene(t)
  const {me}=s
  const a=await me.say('experience','甲')
  const b=await me.say('experience','乙')
  const first=await me.say('precedes','先甲',{from:[a,a],to:b})
  const app=await me.say('application','用上了',{occasion:a,uses:b})
  const solved=await me.say('resolution','想通了',{settles:b,occasion:a,by:app})
  await compare(s,[solved,first])
  const reverse=await me.say('precedes','先乙',{from:b,to:a})
  await me.say('precedes','有歧义',{from:[a,b],to:a})
  await me.say('precedes','先乙再甲',{from:b,to:[a,a]})
  await compare(s,[first])
  await compare(s,[reverse])
  await me.withdraw(reverse)
  await compare(s,[reverse,first,solved])
})

test('整库读权、撤权、未知编号、参数形状和返回值隔离',async t=>{
  const {api,bind,me}=await scene(t)
  const key=await me.say('question','原文')
  const reader=await bind('view','reader')
  const write=await bind('mobile2','owner','me',{allowed:['head','say']})
  await assert.rejects(api.select(write.ticket,[key]),{code:'DENIED'})
  await assert.rejects(api.select(reader.ticket,[key,'missing']),{code:'NOT_FOUND'})
  const bad=Object.defineProperty([],'0',{get(){throw Error('getter')}})
  for(const ids of [null,key,[],[null],bad,Array(33).fill(key)]){
    await assert.rejects(api.select(reader.ticket,ids),{code:'INVALID'})
  }
  const result=await api.select(reader.ticket,[key])
  result.items[0].args.text='修改'
  assert.equal((await api.select(reader.ticket,[key])).items[0].args.text,'原文')
  await api.revoke(reader.ticket)
  await assert.rejects(api.select(reader.ticket,[key]),{code:'RESET'})
})

test('无关历史不触发翻页或逐条查找',async t=>{
  const base=memoryStore()
  let gets=0
  const store={...base,readTx:fn=>base.readTx(tx=>fn({
    ...tx,page(){assert.fail('全库翻页')},get(...args){gets++;return tx.get(...args)}
  }))}
  const {me,api}=await scene(t,{store})
  const key=await me.say('question','原问')
  gets=0
  await api.select(me.ticket,[key])
  const before=gets
  for(let i=0;i<1000;i++)await me.say('experience','无关')
  gets=0
  assert.equal((await api.select(me.ticket,[key])).through,1001)
  assert.equal(gets,before)
})
test('长依赖链迭代读取，超过上限明确失败，不返回缺少依据的局部结果',async()=>{
  const {selectCurrent}=await import('../core/domain/select.js')
  const tx={last:10001,get(map,id){
    if(map==='events'){
      const seq=Number(id)
      return {id,seq,op:'say',args:{kind:'attempt',links:seq===1?[]:[{as:'dependsOn',id:String(seq-1)}]}}
    }
  }}
  assert.equal(selectCurrent(tx,['10000']).items.length,1)
  assert.throws(()=>selectCurrent(tx,['10001']),{code:'LIMIT'})
})
