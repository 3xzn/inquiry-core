import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scene} from './scene.mjs'

const page={after:0,through:null,limit:100}

test('作者、入口、写端、原件与本人原话分开筛选，提交时间不决定顺序',async t=>{
  const at=[25,20,30,10,60,50]
  const {me,api,tutor,source,bind}=await scene(t,{clock:()=>at.shift()})
  const chat=await bind('desktop','owner','me',{writer:'compose',originAuthority:'host'})
  const where={resource:'书 A',revision:'v1',part:'1',label:'原书'}
  const a=await source.write('pin',where)
  const b=await source.write('pin',{...where,revision:'v2'})
  const c=await chat.write('say',{kind:'experience',text:'原话',links:[],
    origin:{authority:'host',source:where.resource,revision:'v1',part:'m1'}})
  const d=await tutor.say('question','候选')
  const find=(filter,p=page)=>api.find(me.ticket,filter,p)
  const ids=async filter=>(await find(filter)).items.map(e=>e.id)
  assert.deepEqual(await ids({actor:'me',via:'desktop',writer:'compose'}),[c])
  assert.deepEqual(await ids({resource:'书 A'}),[a,b])
  assert.deepEqual(await ids({source:'书 A',authority:'host'}),[c])
  assert.deepEqual(await ids({since:20,until:30}),[a,b])
  assert.deepEqual(await ids({actor:'agent'}),[d])
  assert.deepEqual(await ids({revision:'v1'}),[a,c])
  const first=await find({},{...page,limit:1})
  await me.say('question','新')
  assert.deepEqual((await find({},{...page,after:first.next,through:first.through})).items.map(e=>e.id),[b,c,d])
  for(const f of [{sql:'x'},null,{source:'a',resource:'b'},{since:3,until:1},{via:' '},{writer:5}]){
    await assert.rejects(find(f),{code:'INVALID'})
  }
  await api.revoke(me.ticket)
  await assert.rejects(find({}),{code:'RESET'})
})

test('来源和版本精确匹配，残缺 UTF-16 不与替换字符或其他标识混同',async t=>{
  const {api,me,bind,source}=await scene(t)
  const chat=await bind('desk2','owner','me',{originAuthority:'host'})
  const names=['x\ud800','x\ud801','x\udc00','x\ufffd','x\u0000a','x\u0000b','x\\ud800','文献😀']
  const cases=[]
  for(const name of names){
    const p=await source.write('pin',{resource:name,revision:name,part:'1',label:'文献'})
    const s=await chat.write('say',{kind:'experience',text:'原话',links:[],
      origin:{authority:'host',source:name,revision:name,part:'1'}})
    cases.push([name,p,s])
  }
  const ids=async filter=>(await api.find(me.ticket,filter,page)).items.map(e=>e.id)
  for(const [name,p,s] of cases){
    assert.deepEqual(await ids({resource:name}),[p])
    assert.deepEqual(await ids({source:name}),[s])
    assert.deepEqual(await ids({revision:name}),[p,s])
  }
})

test('固定上界沿引用双向限深，重复端点和共同根据去重，超量明示',async t=>{
  const {me,api}=await scene(t)
  const a=await me.say('attempt','同一份根据')
  const b=await me.say('reason','一',{about:[a,a]})
  const c=await me.say('reason','二',{basis:a})
  const d=await me.say('account','解释',{basis:[b,c]})
  const read=(id,opts)=>api.walk(me.ticket,id,{direction:'out',depth:2,limit:4,through:null,...opts})
  const forward=await read(d)
  assert.equal(forward.partial,true)
  assert.equal(forward.truncated,false)
  assert.deepEqual(forward.nodes.map(n=>[n.depth,n.event.id]),[[0,d],[1,b],[1,c],[2,a]])
  assert.equal((await read(d,{limit:3})).truncated,true)
  const reverse=await read(a,{direction:'in'})
  assert.deepEqual(reverse.nodes.map(n=>n.event.id),[a,...[b,c].sort(),d])
  const later=await me.judge(a,'understand','no')
  assert.deepEqual(await read(a,{direction:'in',through:4}),reverse)
  assert.equal((await read(a,{direction:'in'})).truncated,true)
  assert.equal((await read(later,{depth:0})).nodes.length,1)
  await assert.rejects(read(later,{through:4}),{code:'NOT_FOUND'})
  for(const bad of [{limit:101},{depth:9},{direction:'other'},{through:999}]){
    await assert.rejects(read(a,bad),{code:'INVALID'})
  }
})
