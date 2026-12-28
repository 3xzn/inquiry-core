import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scene} from './scene.mjs'
import {memoryStore} from '../core/service/memory.js'

const first={after:null,through:null,limit:2}

test('同一事件多次引用只翻出一次，固定上界跨页，判断与修订也可追查',async t=>{
  let counter=0
  const {me,phone,api}=await scene(t,{newId:()=>['root','z','a','B','b','A','y','x'][counter++]})
  const root=await me.say('attempt','原尝试')
  const a=await me.say('account','解释',{basis:[root,root],about:root})
  const b=await phone.say('reason','理由',{about:root})
  const c=await me.judge(root,'understand','yes')
  const d=await me.judge(a,'endorse','no',null,root)
  const e=await me.withdraw(root)
  const read=(id,page=first)=>api.references(me.ticket,id,page)
  const page=await read(root)
  assert.deepEqual(page,{through:6,ids:[e,c],next:c})
  const added=await me.say('experience','之后',{about:root})
  const cleared=await me.judge(a,'endorse','clear',d,root)
  const next=await read(root,{...first,after:page.next,through:page.through})
  assert.deepEqual(next,{through:6,ids:[b,d],next:d})
  assert.deepEqual(await read(root,{...first,after:next.next,through:6}),{through:6,ids:[a],next:null})
  assert.deepEqual((await read(root,{...first,limit:100})).ids,[a,b,c,d,e,added,cleared].sort())
  assert.deepEqual((await read(d)).ids,[cleared])
  assert.deepEqual((await read(added)).ids,[])
  await assert.rejects(read(added,{...first,through:6}),{code:'NOT_FOUND'})
})

test('分页复核读权，拒绝错误游标、未来上界、错形参数及换票',async t=>{
  const {api,me,bind}=await scene(t)
  const root=await me.say('question','问')
  const write=await bind('limited','owner','me',{allowed:['say']})
  await assert.rejects(api.references(write.ticket,'missing',first),{code:'DENIED'})
  for(const page of [null,{}, {...first,after:root}, {...first,limit:101}, {...first,limit:0},
    {...first,through:2},{...first,after:1,through:1},{...first,other:1}]){
    await assert.rejects(api.references(me.ticket,root,page),{code:'INVALID'})
  }
  const reader=await bind('r','reader')
  const refresh=api.track(reader.ticket,[root])
  await refresh()
  await bind('r','reader')
  await assert.rejects(refresh(),{code:'RESET'})
  await assert.rejects(api.references(reader.ticket,root,first),{code:'RESET'})
})

test('跟踪结果逐笔比对完整回放，含多跳、重复同值、相反先后主张与方面修订',async t=>{
  const {api,me,phone}=await scene(t)
  const q=await me.say('question','甲')
  const a=await me.say('account','乙',{responds:q})
  const p=await me.say('precedes','先甲',{from:q,to:a})
  const j=await me.judge(a,'endorse','yes',null,q)
  const u=await me.say('use','据此',{requiresJudgment:j})
  const v=await me.say('reason','下一步',{dependsOn:u})
  const ids=[p,j,v]
  const refresh=api.track(me.ticket,[...ids])
  async function compare(){
    const full=await me.view()
    const view=await refresh()
    assert.equal(view.through,full.through)
    assert.deepEqual(view.items,full.items.filter(e=>ids.includes(e.id)))
    assert.deepEqual(view.statements,full.statements.filter(e=>ids.includes(e.id)))
    assert.deepEqual(view.heads,full.heads.filter(id=>ids.includes(id)))
    view.items[0].args.text='不要留存'
    view.statements[0].opposite.push('不要留存')
    view.heads.length=0
  }
  await compare()
  await compare()
  const x=await phone.say('experience','别处')
  await phone.withdraw(x)
  await compare()
  await phone.say('precedes','无关',{from:a,to:x})
  await compare()
  await phone.say('precedes','相反',{from:[a,a],to:q})
  await compare()
  await phone.judge(a,'endorse','yes',j,q)
  await compare()
  await me.withdraw(q)
  await compare()
})

test('未受影响时跳过依赖回放，候选过多回到局部计算，撤权后拒绝复用',async t=>{
  const base=memoryStore()
  let lookups=0
  const store={...base,readTx:fn=>base.readTx(tx=>fn({...tx,
    get(map,id){if(map==='edits')lookups++;return tx.get(map,id)}
  }))}
  const {api,me}=await scene(t,{store})
  const a=await me.say('attempt','原尝试')
  const b=await me.say('other','依赖',{dependsOn:a})
  const ids=[b]
  const refresh=api.track(me.ticket,ids)
  ids[0]=a
  assert.equal((await refresh()).items[0].id,b)
  assert.equal(lookups,2)
  const x=await me.say('attempt','其他尝试')
  await me.withdraw(x)
  await refresh()
  assert.equal(lookups,2)
  for(let i=0;i<257;i++)await me.withdraw(await me.say('attempt','其他'))
  await refresh()
  assert.equal(lookups,4)
  await me.withdraw(a)
  assert.deepEqual((await refresh()).statements[0].review,[a])
  assert.equal(lookups,6)
  await api.revoke(me.ticket)
  await assert.rejects(refresh(),{code:'RESET'})
})
