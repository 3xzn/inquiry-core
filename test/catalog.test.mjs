// Synthetic bibliography. A curator's reconstruction of a paper is attributed
// to the curator, not to the author whose work is cited.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openCore,snapshot} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'
import {command,link,row} from './scene.mjs'

test('独立编目库：百份合成材料、千条问法、版本、异议和纠正可独立追溯',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'ic-catalog-'))
  const path=join(dir,'catalog.db'),stores=[]
  t.after(()=>{for(const s of stores)s.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})})
  function open(mode){
    const store=openStore({path,mode})
    stores.push(store)
    return {api:openCore({store,owner:'editor',space:'catalog'}),store}
  }
  const {api,store}=open('create')
  const issue=(role,actor,allowed)=>api.issue({role,actor,via:'desk',writer:actor,allowed})
  const editor=await issue('owner','editor',['read','say','amend'])
  const agent=await issue('agent','assistant',['say','amend'])
  const provider=await issue('provider','papers',['pin'])
  const page={after:0,through:null,limit:100}
  const pin=(key,resource,revision)=>command('pin',{resource,revision,part:'discussion',label:resource},key)
  const say=(key,kind,text,links)=>command('say',{kind,text,links},key)
  const questions=[],sources=[]
  for(let i=0;i<100;i++){
    const [p]=await api.batch(provider,[pin('p.'+i,'paper.'+i,'1')])
    const batch=Array.from({length:10},(_,j)=>say('q.'+i+'.'+j,'question',
      '在条件 '+j+' 下，样本选择是否影响结论？',[link('evidence',p.id)]))
    sources.push(p)
    questions.push(...await api.batch(editor,batch))
  }
  const q=questions[0],other=questions[10]
  assert.equal(q.args.text,other.args.text)
  assert.notEqual(q.id,other.id)
  const [newEdition]=await api.batch(provider,[pin('new','paper.0','2')])
  const [same,claim]=await api.batch(agent,[
    say('same','sameQuestion','只在样本选择方面比较',[link('from',q.id),link('to',other.id)]),
    say('claim','resolution','此限定下已有解答',[link('settles',q.id),link('evidence',sources[0].id)])])
  const [objection,summary]=await api.batch(editor,[
    say('objection','reason','新版修改了适用条件',[link('challenges',claim.id),link('evidence',newEdition.id)]),
    say('summary','synthesis','保留争议',[link('basis',claim.id),link('dependsOn',claim.id),link('limit',{at:0})])])
  const track=api.track(editor,[summary.id])
  const before=await track()
  assert.deepEqual(before.statements[0].review,[])
  const correction=command('amend',{original:claim.id,prev:null,change:'withdraw',replacement:null},'withdraw')
  await assert.rejects(api.batch(editor,[correction]),{code:'DENIED'})
  await api.batch(agent,[correction])
  assert.deepEqual((await track()).statements[0].review,[claim.id])
  const port=await api.connect(editor)
  const past=await snapshot(port,{through:before.through})
  assert.equal(row(past,claim.id).historical,false)
  assert.deepEqual(past.heads,[])
  store.prepareIndexes()
  await api.close()
  const {api:reopened,store:copy}=open('existing')
  copy.rebuild()
  const current=await snapshot(await reopened.connect(editor))
  const indexed=current.items.filter(e=>e.args.kind==='question')
  assert.deepEqual(indexed,questions)
  assert.equal(row(current,claim.id).historical,true)
  assert.equal(row(current,objection.id).changed[0],claim.id)
  assert.deepEqual(row(current,summary.id).review,[claim.id])
  assert.equal(same.actor,'assistant')
  assert.deepEqual(current.heads,[])
  const found=await reopened.find(editor,{actor:'papers',resource:'paper.0',revision:'1'},page)
  assert.deepEqual(found.items,[sources[0]])
  const all=[]
  let cursor={after:null,through:null,limit:3}
  do{
    const result=await reopened.references(editor,sources[0].id,cursor)
    all.push(...result.ids)
    cursor={after:result.next,through:result.through,limit:3}
  }while(cursor.after!==null)
  assert.deepEqual(all,[...questions.slice(0,10).map(e=>e.id),claim.id].sort())
  const walk=await reopened.walk(editor,objection.id,{direction:'out',depth:2,limit:20,through:null})
  assert.equal(walk.truncated,false)
  assert.deepEqual(new Set(walk.nodes.map(n=>n.event.id)),new Set(
    [objection.id,claim.id,q.id,sources[0].id,newEdition.id]))
})
