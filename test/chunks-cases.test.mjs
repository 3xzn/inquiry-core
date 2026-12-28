import test from 'node:test'
import assert from 'node:assert/strict'
import {scene,command} from './scene.mjs'

const say=(text,key)=>[command('say',{kind:'other',text,links:[]},key)]
const delay=()=>new Promise(resolve=>setTimeout(resolve,20))

test('第二批无效时保留已提交首批，从头原键重放不重复',async t=>{
  const {api,me,phone}=await scene(t)
  const first=[
    command('say',{kind:'other',text:'第一批甲',links:[]},'first.a'),
    command('say',{kind:'other',text:'第一批乙',links:[]},'first.b'),
  ]
  const invalid=[command('say',{kind:'other',text:' ',links:[]},'bad')]
  async function* source(){yield first; yield invalid}
  const yielded=[]
  await assert.rejects(async()=>{
    for await(const chunk of api.batches(me.ticket,source())) yielded.push(chunk)
  },{code:'INVALID'})
  assert.equal(yielded.length,1)
  assert.deepEqual(yielded[0].map(e=>e.args.text),['第一批甲','第一批乙'])
  const committed=yielded[0].map(e=>e.id)
  assert.deepEqual((await phone.view()).items.map(e=>e.id),committed)
  async function* replay(){yield first}
  const again=[]
  for await(const chunk of api.batches(me.ticket,replay())) again.push(chunk)
  assert.equal(again.length,1)
  assert.deepEqual(again[0].map(e=>e.id),committed)
  assert.deepEqual((await phone.view()).items.map(e=>e.id),committed)
})

test('提前退出后不再拉取或提交第三批',async t=>{
  const {api,me,phone}=await scene(t)
  let pulled=0
  async function* source(){
    for(const [i,text] of ['第一批','第二批','第三批'].entries()){
      pulled++; yield say(text,`early.${i}`)
    }
  }
  for await(const chunk of api.batches(me.ticket,source())){
    assert.equal(chunk.length,1)
    break
  }
  await delay()
  assert.equal(pulled,1)
  assert.deepEqual((await phone.view()).items.map(e=>e.args.text),['第一批'])
})

test('中途取消会拒绝挂起的下一批，且不拉取或提交第三批',async t=>{
  const {api,me,phone}=await scene(t)
  const controller=new AbortController()
  let pulled=0,release,reached
  const gate=new Promise(resolve=>release=resolve)
  const atGate=new Promise(resolve=>reached=resolve)
  async function* source(){
    pulled++; yield say('第一批','cancel.a')
    pulled++; reached(); await gate; yield say('第二批','cancel.b')
    pulled++; yield say('第三批','cancel.c')
  }
  const stream=api.batches(me.ticket,source(),{signal:controller.signal})
  const first=await stream.next()
  assert.equal(first.done,false); assert.equal(first.value.length,1)
  const second=stream.next()
  await atGate
  assert.equal(pulled,2)
  controller.abort(); release()
  await assert.rejects(second,e=>e?.name==='AbortError')
  await delay()
  assert.equal(pulled,2)
  assert.deepEqual((await phone.view()).items.map(e=>e.args.text),['第一批'])
})

test('中途撤权后下一批重查票据并拒绝，不提交后续批',async t=>{
  const {api,me,phone}=await scene(t)
  let pulled=0
  async function* source(){
    for(const [i,text] of ['第一批','第二批','第三批'].entries()){
      pulled++; yield say(text,`revoke.${i}`)
    }
  }
  const stream=api.batches(me.ticket,source())
  const first=await stream.next()
  assert.equal(first.done,false); assert.equal(first.value.length,1)
  await api.revoke(me.ticket)
  await assert.rejects(stream.next(),e=>e?.code==='RESET')
  await delay()
  assert.ok(pulled<3)
  assert.deepEqual((await phone.view()).items.map(e=>e.args.text),['第一批'])
})
