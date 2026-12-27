// Characterization of candidate 0.1. These observations are not a new specification.
import test from 'node:test'
import assert from 'node:assert/strict'
import {lab,version as v} from './core.mjs'
import {inspect} from './meaning.mjs'
const text='黎曼猜想如何证明？'
function fixture(){
  const p=lab()({space:'example',actor:'learner',role:'owner',via:'chat',allowed:['read','say']})
  function say(key,kind='question',body=text,links=[]){
    const res=p({v,op:'say',key,args:{kind,text:body,links}})
    assert.equal(res.ok,true,res.error)
    return res.result.id
  }
  const rows=()=>p({v,op:'read',args:{after:0,through:null,limit:100}}).result.items
  const status=id=>inspect(rows()).find(x=>x.id===id).status
  return {say,rows,status}
}
test('0.1 重试与三次独立表达可以分开，文本相同不能证明有几个疑问',()=>{
  const {say,rows,status}=fixture()
  const first=say('first','experience')
  assert.equal(say('first','experience'),first)
  say('second','experience');say('third','experience')
  assert.equal(rows().length,3)
  assert.equal(status(first),'recorded')
  assert.equal(rows().filter(x=>x.args.kind==='question').length,0)
})
test('0.1 入口选定 question 后，投影按记录数给出 asked，无法独自辨认连续性',()=>{
  const {say,rows,status}=fixture()
  const ids=[say('one'),say('two'),say('three')]
  assert.equal(new Set(ids).size,3)
  assert.deepEqual(ids.map(status),['asked','asked','asked'])
  assert.equal(rows().length,3)
})
test('0.1 同文异号没有自动继承解答，另一次明确应用才对齐',()=>{
  const {say,status}=fixture()
  const a=say('q1'),b=say('q2')
  const link=(as,id)=>({as,id})
  const x=say('a','account','虚构的回应甲',[link('responds',a)])
  const report=(key,q,by)=>say(key,'resolution','虚构的解答自述',[link('settles',q),link('by',by)])
  assert.equal(status(report('r1',a,x)),'self-reported-resolution')
  assert.equal(status(report('r2',b,x)),'unverified-resolution')
  const y=say('b','account','本人另行说明这一理由怎样回应本次追究',[link('basis',x),link('responds',b)])
  assert.equal(status(report('r3',b,y)),'self-reported-resolution')
})
