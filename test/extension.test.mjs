import test from 'node:test'
import assert from 'node:assert/strict'
import {openCore,snapshot,version} from '../core/index.js'

async function setup(t){
  const api=await openCore({space:'s',owner:'me'})
  t.after(()=>api.close())
  const port=await api.connect(await api.issue({
    actor:'me',role:'owner',via:'web',writer:'me',allowed:['say','amend','read'],
  }))
  let n=0
  const say=async(kind,text,links=[])=>{
    const r=await port({v:version,op:'say',key:`k${++n}`,args:{kind,text,links}})
    assert.equal(r.ok,true,r.error)
    return r.result.id
  }
  return {port,say}
}
const link=(as,id)=>({as,id})
const row=(snap,id)=>snap.statements.find(s=>s.id===id)

test('0.6 扩展词只列 unknown 且不补足缺项',async t=>{
  const {port,say}=await setup(t)
  const seed=await say('experience','原先的尝试')
  const links=[link('x.evidence',seed),link('x.evidence',seed),link('x.later',seed)]
  const ext=await say('x.note','扩展读法',links)
  const acc=await say('account','只写了扩展角色',[link('x.responds',seed)])
  const snap=await snapshot(port)
  assert.deepEqual(snap.items.find(e=>e.id===ext).args.links,links)
  assert.equal(row(snap,ext).kind,'x.note')
  assert.deepEqual(row(snap,ext).missing,[])
  assert.deepEqual(row(snap,ext).unknown,['x.note','x.evidence','x.later'])
  assert.deepEqual(row(snap,acc).missing,['responds','basis','connection','result'])
  assert.deepEqual(row(snap,acc).unknown,['x.responds'])
})

test('拼错角色或非法扩展角色被拒绝且不留下事件',async t=>{
  const {port,say}=await setup(t)
  const seed=await say('experience','已有的一句话')
  for(const [i,as] of ['respond','Basis','x.'].entries()){
    const r=await port({v:version,op:'say',key:`bad.${i}`,args:{
      kind:'account',text:'非法角色',links:[link(as,seed)],
    }})
    assert.equal(r.ok,false)
    assert.equal(r.error,'INVALID')
  }
  const snap=await snapshot(port)
  assert.equal(snap.through,1)
  assert.deepEqual(snap.items.map(e=>e.id),[seed])
  assert.deepEqual(snap.statements.map(e=>e.id),[seed])
})

test('重复角色引用按首次出现保序去重',async t=>{
  const {port,say}=await setup(t)
  const d=await say('experience','先独立尝试')
  const x=await say('reason','当时可用的方法')
  const u1=await say('application','第一次应用',[link('occasion',d),link('uses',x)])
  const u2=await say('application','第二次应用',[link('occasion',d),link('uses',x)])
  const q=await say('question','这次想解开什么')
  const raw=[link('settles',q),link('occasion',d),link('by',u2),link('by',u1),link('by',u2)]
  const report=await say('resolution','两次应用均对应同一场合',raw)
  const a=await say('experience','前一项活动')
  const b=await say('attempt','后一项活动')
  const same=await say('sameQuestion','重复 from', [link('from',a),link('from',a),link('to',b)])
  const snap=await snapshot(port)
  assert.deepEqual(snap.items.find(e=>e.id===report).args.links,raw)
  assert.deepEqual(row(snap,report).matchedBy,[u2,u1])
  assert.deepEqual(row(snap,report).unmatchedBy,[])
  assert.deepEqual(row(snap,report).issues,[])
  assert.deepEqual(row(snap,same).issues,[])
  assert.deepEqual(row(snap,same).missing,[])
})

test('先后关系相反且更正后仍保留历史争议',async t=>{
  const {port,say}=await setup(t)
  const a=await say('experience','我先独立尝试')
  const b=await say('attempt','后来才看到提示')
  const first=await say('precedes','先尝试后看到提示',[link('from',a),link('to',b)])
  const second=await say('precedes','先看到提示后尝试',[link('from',b),link('to',a)])
  let snap=await snapshot(port)
  assert.deepEqual(row(snap,first).opposite,[second])
  assert.deepEqual(row(snap,second).opposite,[first])
  assert.deepEqual(row(snap,first).issues,[])
  const changed=await port({v:version,op:'amend',key:'fix.order',args:{
    original:first,prev:null,change:'withdraw',replacement:null,
  }})
  assert.equal(changed.ok,true,changed.error)
  snap=await snapshot(port)
  assert.equal(row(snap,first).historical,true)
  assert.equal(row(snap,second).historical,false)
  assert.deepEqual(row(snap,first).opposite,[second])
  assert.deepEqual(row(snap,second).opposite,[first])
})
