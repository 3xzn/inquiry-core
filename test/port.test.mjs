import test from 'node:test'
import assert from 'node:assert/strict'
import {snapshot,version} from 'inquiry-core'
import {scene,ok,command,row,event} from './scene.mjs'

const origin={authority:'dsh',source:'chat.m1',revision:'r1',part:'body'}
const raw={kind:'experience',text:'黎曼猜想如何证明？',links:[]}
const where=target=>({target,aspect:null,axis:'endorse'})
const rejected=(result,error)=>assert.deepEqual(result,{v:version,ok:false,error})

test('固定原件的成组末笔判断只读本人整项，在同一上界核对权限与撤回',async t=>{
  const {api,me,source,tutor,bind}=await scene(t)
  const pin=part=>source.write('pin',{resource:'demo',revision:'one',part,label:'原件'})
  const a=await pin('a'),b=await pin('b')
  const id=await me.judge(a,'understand','yes')
  await me.judge(a,'endorse','no',null,b)
  const cut=await api.pinHeads(me.ticket,[b,a])
  assert.equal(cut.through,(await me.view()).through)
  assert.deepEqual(cut.rows,[{understand:null,endorse:null},{understand:{id,value:'yes'},endorse:null}])
  const cleared=await me.judge(a,'understand','clear',id)
  assert.deepEqual((await api.pinHeads(me.ticket,[a])).rows[0].understand,{id:cleared,value:'clear'})
  await assert.rejects(api.pinHeads(me.ticket,[id]),{code:'REVIEW'})
  await assert.rejects(api.pinHeads(me.ticket,Array(33).fill(a)),{code:'INVALID'})
  await assert.rejects(api.pinHeads(tutor.ticket,[a]),{code:'DENIED'})
  const only=await bind('head','owner','me',{allowed:['head']})
  await assert.rejects(api.pinHeads(only.ticket,[a]),{code:'DENIED'})
  await api.revoke(me.ticket)
  await assert.rejects(api.pinHeads(me.ticket,[a]),{code:'RESET'})
})

test('发票只接受普通权限数组，拒绝二次读取变更及访问器，原授权保持有效',async t=>{
  const {api,bind}=await scene(t)
  const reader=await bind('panel','reader')
  let calls=0
  const allowed=['read']
  Object.defineProperty(allowed,0,{get(){return ++calls===1?'read':'judge'}})
  await assert.rejects(api.issue({...reader.grant,allowed}),{code:'INVALID'})
  assert.equal(calls,0)
  rejected(await reader.send('say',raw,'x'),'DENIED')
  assert.deepEqual((await reader.view()).items,[])
})

test('同文同题说三次，转发同一段原话与重试同一次命令分别处理',async t=>{
  const {me,bind}=await scene(t)
  const a=await bind('a','owner','me',{originAuthority:'dsh'})
  const b=await bind('b','owner','me',{originAuthority:'dsh'})
  const args={...raw,origin}
  const id=await a.write('say',args,'k')
  assert.equal(await a.write('say',{origin,...raw},'k'),id)
  assert.equal(await b.write('say',args,'other'),id)
  rejected(await a.send('say',{...args,text:'异文'},'k'),'KEY_REUSED')
  rejected(await b.send('say',{...args,text:'异文'},'other2'),'ORIGIN_CONFLICT')
  rejected(await me.send('say',args,'untrusted'),'DENIED')
  rejected(await a.send('say',{...args,kind:'question'},'false'),'INVALID')
  const second=await me.write('say',raw)
  const third=await a.write('say',raw)
  const s=await me.view()
  assert.deepEqual(s.items.map(e=>e.id),[id,second,third])
  assert.equal(event(s,id).via,'a')
  assert.deepEqual(s.statements.map(x=>x.kind),['experience','experience','experience'])
})

test('原件按提供者、版本和局部共引，异名冲突，换版不继承表态',async t=>{
  const {me,source,bind}=await scene(t)
  const same=await bind('mobile','provider')
  const other=await bind('web','provider','editor')
  const args={resource:'title',revision:'rev1',part:'p2',label:'短名'}
  const first=await source.write('pin',args)
  assert.equal(await same.write('pin',args),first)
  rejected(await source.send('pin',{...args,label:'改名'},'change'),'CONFLICT')
  await me.judge(first,'endorse','no')
  for(const id of [await other.write('pin',args),await source.write('pin',{...args,revision:'rev2'})]){
    assert.notEqual(first,id)
    assert.equal(ok(await me.send('head',where(id))),null)
  }
})

test('两端争用同一旧编号只成功一次，原样重试不重复提交',async t=>{
  const {me,phone}=await scene(t)
  const target=await me.say('other','译法')
  const args={...where(target),value:'yes',prev:null}
  const outcomes=await Promise.all([me,phone].map(p=>p.send('judge',args,'shared')))
  assert.equal(outcomes.filter(r=>r.ok).length,1)
  rejected(outcomes.find(r=>!r.ok),'STALE')
  const winner=outcomes[0].ok?me:phone
  const id=ok(await winner.send('judge',args,'shared')).id
  const clear=await me.judge(target,'endorse','clear',id)
  assert.equal(ok(await winner.send('judge',args,'shared')).id,id)
  assert.equal(ok(await phone.send('head',where(target))).id,clear)
  rejected(await me.send('judge',{...args,value:'clear',prev:clear},'again'),'INVALID')
  assert.equal((await me.view()).items.length,3)
})

test('更正归原作者，不能换掉旧链接。更正失败也不隐去新说法',async t=>{
  const {me,tutor}=await scene(t)
  const a=await tutor.say('question','甲')
  const b=await tutor.say('question','乙')
  const amend={original:a,prev:null,change:'replace',replacement:b}
  rejected(await me.send('amend',amend,'no'),'DENIED')
  const change=await tutor.write('amend',amend)
  rejected(await tutor.send('amend',amend,'again'),'STALE')
  const old=await me.say('experience','他说过甲',{about:a})
  await tutor.withdraw(a,change)
  const s=await me.view()
  assert.equal(row(s,a).historical,true)
  assert.equal(row(s,b).historical,false)
  assert.deepEqual(row(s,old).changed,[a])
  assert.equal(event(s,old).args.links[0].id,a)
})

test('续签与撤权在旧回执和下一页读取之前生效，其他用途不受影响',async t=>{
  const {api,me,bind}=await scene(t)
  const other=await bind('desk','owner','me',{binding:'other'})
  await me.write('say',raw,'first')
  await other.write('say',raw,'second')
  const newer=await api.issue(me.grant)
  await api.revoke(me.ticket)
  rejected(await me.send('say',raw,'first'),'RESET')
  const port=await api.connect(newer)
  let count=0
  const revoked=async c=>{
    if (++count===2) await api.revoke(newer)
    return port(c)
  }
  await assert.rejects(snapshot(revoked,{limit:1}),{code:'RESET'})
  assert.equal((await other.view()).items.length,2)
  await assert.rejects(api.connect(newer),{code:'RESET'})
  await api.close()
  rejected(await other.send('say',raw,'second'),'RESET')
})

test('拒绝越权、错误版本、未声明字段、异常数值和越界参数，错误不回显内容',async t=>{
  const {me,api,bind,tutor}=await scene(t)
  await assert.rejects(api.issue({...me.grant,actor:'imposter'}),{code:'DENIED'})
  await assert.rejects(api.issue({...me.grant,allowed:['pin']}),{code:'DENIED'})
  const reader=await bind('reader','reader')
  rejected(await reader.send('say',raw,'x'),'DENIED')
  rejected(await tutor.send('judge',{},'x'),'DENIED')
  rejected(await me.port({...command('say',raw,'x'),v:'0.5'}),'VERSION')
  rejected(await me.port({...command('say',raw,'x'),actor:'teacher'}),'INVALID')
  rejected(await me.send('say',{...raw,links:[{as:'about',id:'private'}]},'x'),'NOT_FOUND')
  for (const args of [{...raw,text:' '},{...raw,links:Array(33).fill({as:'about',id:'x'})},
    {...raw,text:'a'.repeat(4001)},{...raw,extra:undefined},{...raw,links:new Array(1)}]) {
    rejected(await me.send('say',args,'x'),'INVALID')
  }
  for (const limit of [NaN,Infinity,null,0,101,1.2]) {
    rejected(await me.send('read',{after:0,through:null,limit}),'INVALID')
  }
  assert.equal((await me.view()).through,0)
  await me.write('say',raw,'x')
})

test('返回值和输入参数不暴露内存状态，同一编号在不同学习范围不互通',async t=>{
  const {me}=await scene(t)
  const {me:elsewhere}=await scene(t,{space:'other'})
  const args={...raw,links:[]}
  const result=ok(await me.send('say',args,'k'))
  result.args.text='覆盖'
  args.links.push({as:'about',id:result.id})
  const first=await me.view()
  first.items[0].args.text='改写'
  assert.deepEqual((await me.view()).items[0].args,raw)
  rejected(await elsewhere.send('head',where(result.id)),'NOT_FOUND')
})

test('分页期间写入不混进旧历史，页间混版、漏引、重复和游标漂移中断读取',async t=>{
  const {me}=await scene(t)
  const a=await me.write('say',raw)
  await me.say('other','回看',{about:a})
  const before=await me.view()
  let count=0
  const delayed=await snapshot(async cmd=>{
    const page=await me.port(cmd)
    if (++count===1) await me.withdraw(a)
    return page
  },{limit:1})
  assert.deepEqual(delayed,before)
  for(const mutate of [p=>p.through++,p=>p.items[0].seq=1,p=>p.items[0].id=a,
    p=>p.next=1,p=>p.items[0].args.links[0].id='missing']){
    const malformed=async cmd=>{
      const reply=await me.port(cmd)
      if(cmd.args.after===1) mutate(reply.result)
      return reply
    }
    await assert.rejects(snapshot(malformed,{limit:1}),{code:'INVALID_SNAPSHOT'})
  }
  await assert.rejects(snapshot(()=>({v:'0.5'})),{code:'VERSION'})
})

test('失败不推进序号、不留成功回执',async t=>{
  const {me}=await scene(t,{newId:()=> 'constant',clock:()=>42})
  await me.write('say',raw)
  rejected(await me.send('say',raw,'second'),'STORAGE')
  rejected(await me.send('say',{...raw,text:'重试'},'second'),'STORAGE')
  assert.equal((await me.view()).through,1)
})
