import test from 'node:test'
import assert from 'node:assert/strict'
import {scene,command,ok,row} from './scene.mjs'

const fails=(promise,...codes)=>assert.rejects(promise,e=>codes.includes(e?.code))

test('批内引用按序解析，单条重放返回同一编号',async t=>{
  const {api,me,phone}=await scene(t)
  const commands=[
    command('say',{kind:'other',text:'原件',links:[]},'one'),
    command('say',{kind:'other',text:'引用原件',links:[{as:'about',id:{at:0}}]},'two'),
  ]
  const events=await api.batch(me.ticket,commands)
  assert.equal(Array.isArray(events),true)
  assert.deepEqual(events.map(e=>[e.v,e.op]),[['0.6','say'],['0.6','say']])
  assert.equal(events[1].args.links[0].id,events[0].id)
  assert.equal((await api.batch(me.ticket,[commands[0]]))[0].id,events[0].id)
  assert.equal(ok(await me.send('say',{kind:'other',text:'原件',links:[]},'one')).id,events[0].id)
  await fails(api.batch(me.ticket,[command('say',{kind:'other',text:'异文',links:[]},'one')]),'KEY_REUSED')
  assert.deepEqual((await phone.view()).items.map(e=>e.id),events.map(e=>e.id))
})

test('判断与修订引用同批前项，返回有序事件数组',async t=>{
  const {api,me,tutor}=await scene(t)
  const events=await api.batch(me.ticket,[
    command('say',{kind:'attempt',text:'原尝试',links:[]},'a'),
    command('say',{kind:'reason',text:'判断方面',links:[]},'b'),
    command('judge',{target:{at:0},aspect:{at:1},axis:'endorse',value:'yes',prev:null},'c'),
    command('judge',{target:{at:0},aspect:{at:1},axis:'endorse',value:'clear',prev:{at:2}},'d'),
    command('say',{kind:'attempt',text:'更正后的尝试',links:[]},'e'),
    command('amend',{original:{at:0},prev:null,change:'replace',replacement:{at:4}},'f'),
    command('amend',{original:{at:0},prev:{at:5},change:'withdraw',replacement:null},'g'),
  ])
  assert.deepEqual(events.map(e=>e.op),['say','say','judge','judge','say','amend','amend'])
  assert.equal(events[2].args.target,events[0].id); assert.equal(events[2].args.aspect,events[1].id)
  assert.equal(events[3].args.prev,events[2].id); assert.equal(events[5].args.original,events[0].id)
  assert.equal(events[5].args.replacement,events[4].id); assert.equal(events[6].args.prev,events[5].id)
  assert.equal(row(await tutor.view(),events[0].id).historical,true)
})

test('后项 STALE 时整笔回滚，失败不占用回执',async t=>{
  const {api,me,phone}=await scene(t)
  const target=await me.say('other','判断对象'),head=await me.judge(target,'endorse','yes')
  const before=await phone.view()
  await fails(api.batch(me.ticket,[
    command('say',{kind:'other',text:'应当回滚',links:[]},'rollback'),
    command('judge',{target,aspect:null,axis:'endorse',value:'no',prev:null},'late-stale'),
  ]),'STALE')
  assert.deepEqual(await me.view(),before)
  const retry=await api.batch(me.ticket,[
    command('say',{kind:'other',text:'失败后重试',links:[]},'rollback'),
    command('judge',{target,aspect:null,axis:'endorse',value:'no',prev:head},'late-stale'),
  ])
  assert.deepEqual(retry.map(e=>e.op),['say','judge'])
  const after=await phone.view()
  assert.deepEqual(after.items.map(e=>e.id),[...before.items.map(e=>e.id),...retry.map(e=>e.id)])
  assert.equal(after.items.some(e=>e.args.text==='应当回滚'),false)
})

test('票据权限逐条校验，越权判断整笔拒绝',async t=>{
  const {api,me,phone,tutor}=await scene(t)
  const target=await me.say('question','待判断'),before=await phone.view()
  await fails(api.batch(tutor.ticket,[
    command('say',{kind:'other',text:'先写后拒',links:[]},'deny.say'),
    command('judge',{target,aspect:null,axis:'endorse',value:'yes',prev:null},'deny.judge'),
  ]),'DENIED')
  assert.deepEqual(await phone.view(),before)
  const own=await api.batch(tutor.ticket,[
    command('say',{kind:'other',text:'原话',links:[]},'agent.say'),
    command('say',{kind:'other',text:'更正',links:[]},'agent.next'),
    command('amend',{original:{at:0},prev:null,change:'replace',replacement:{at:1}},'agent.amend'),
  ])
  assert.equal(own.length,3); assert.equal(own[2].args.original,own[0].id)
})

test('重复键、自指和前指引用均整笔拒绝',async t=>{
  const {api,me,phone}=await scene(t),before=await phone.view()
  await fails(api.batch(me.ticket,[
    command('say',{kind:'other',text:'重复键',links:[]},'dup'),
    command('say',{kind:'other',text:'重复键',links:[]},'dup'),
  ]),'INVALID','KEY_REUSED')
  const bad=[
    [command('say',{kind:'other',text:'自指',links:[{as:'about',id:{at:0}}]},'self')],
    [command('say',{kind:'other',text:'前指',links:[{as:'about',id:{at:1}}]},'fwd'),command('say',{kind:'other',text:'后项',links:[]},'next')],
    [command('say',{kind:'other',text:'前指判断',links:[]},'j.a'),command('judge',{target:{at:0},aspect:null,axis:'endorse',value:'yes',prev:{at:2}},'j.b')],
    [command('say',{kind:'other',text:'自指修订',links:[]},'x.a'),command('amend',{original:{at:1},prev:null,change:'withdraw',replacement:null},'x.b')],
  ]
  for(const commands of bad) await fails(api.batch(me.ticket,commands),'INVALID')
  assert.deepEqual(await phone.view(),before)
})

test('批长边界为一至三十二条',async t=>{
  const {api,me,phone}=await scene(t)
  const make=(n,prefix)=>Array.from({length:n},(_,i)=>command('say',{kind:'other',text:`第${i}条`,links:[]},`${prefix}${i}`))
  await fails(api.batch(me.ticket,[]),'INVALID'); await fails(api.batch(me.ticket,make(33,'long')),'INVALID')
  assert.equal((await api.batch(me.ticket,make(1,'one'))).length,1)
  assert.equal((await api.batch(me.ticket,make(32,'max'))).length,32)
  assert.equal((await phone.view()).items.length,33)
})
