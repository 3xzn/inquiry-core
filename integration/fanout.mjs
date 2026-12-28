// Synthetic two-connection test. Never open a caller-supplied database.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openCore,snapshot,version} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'

const dir=mkdtempSync(join(tmpdir(),'ic-fanout-'))
const path=join(dir,'test.db')
const stores=[]
function connect(mode){
  const store=openStore({path,mode})
  stores.push(store)
  return openCore({owner:'me',space:'scale',store})
}
async function median(fn,n=31){
  await fn()
  const times=[]
  for(let i=0;i<n;i++){
    const start=performance.now()
    await fn()
    times.push(performance.now()-start)
  }
  return +times.sort((a,b)=>a-b)[Math.floor(n/2)].toFixed(3)
}

async function run(){
  openStore({path,mode:'create'}).close()
  const db=new DatabaseSync(path)
  try{assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode,'wal')}
  finally{db.close()}
  const writer=connect('existing'),reader=connect('existing')
  const ticket=await reader.issue({actor:'r',role:'reader',via:'atlas',writer:'atlas',allowed:['read']})
  const port=await reader.connect(ticket)
  const w=await writer.connect(await writer.issue({actor:'me',role:'owner',via:'book',writer:'book',allowed:['say','amend']}))
  let n=0
  async function write(op,args){
    const reply=await w({v:version,key:'k'+(++n),op,args})
    assert.ok(reply.ok,reply.error)
    return reply.result.id
  }
  const say=(kind,links=[])=>write('say',{kind,text:'example '+n,links})
  const q=await say('question'),q2=await say('question'),basis=await say('attempt')
  const before=(a,b)=>say('precedes',[{as:'from',id:a},{as:'to',id:b}])
  const order=await before(q,q2)
  const accounts=[]
  for(let i=0;i<12000;i++){
    const id=await say('account',[{as:'responds',id:q},{as:'responds',id:q2},
      {as:'basis',id:basis},{as:'about',id:basis}])
    accounts.push(id)
    await before(q,id)
  }
  const reverse=await before(q2,q)
  let leaf=basis
  for(let i=0;i<512;i++)leaf=await say('other',[{as:'dependsOn',id:leaf}])
  const ids=[order,leaf]
  const read=reader.track(ticket,ids)
  const initial=await read()
  assert.deepEqual(initial.statements[0].opposite,[reverse])
  const page=args=>reader.references(ticket,basis,args)
  const start={after:null,through:null,limit:100}
  const first=await page(start)
  const expected=(await snapshot(port)).items.filter(e=>
    e.op==='say' && e.args.links.some(l=>l.id===basis)).map(e=>e.id).sort()
  assert.equal(expected.length,accounts.length+1)
  const added=await say('attempt',[{as:'about',id:basis}])
  const found=[...first.ids]
  let after=first.next,pages=1
  const then=performance.now()
  while(after!==null){
    const p=await page({after,through:first.through,limit:100})
    found.push(...p.ids)
    pages++
    after=p.next
  }
  const restMs=+(performance.now()-then).toFixed(2)
  assert.deepEqual(found,expected)
  assert.ok(!found.includes(added))
  for(let i=0;i<10000;i++)await say('experience')
  const fresh=()=>reader.select(ticket,ids)
  const deltaStart=performance.now()
  const afterImport=await read()
  const afterImportMs=+(performance.now()-deltaStart).toFixed(3)
  assert.deepEqual(afterImport,await fresh())
  assert.equal(afterImport.through,n)
  const firstPageMs=await median(()=>page(start))
  const localMs=await median(fresh)
  const trackedMs=await median(read)
  await write('amend',{original:basis,prev:null,change:'withdraw',replacement:null})
  const changed=await read()
  const full=await snapshot(port)
  assert.deepEqual(changed.statements,full.statements.filter(e=>ids.includes(e.id)))
  assert.equal(changed.statements[1].review.length,1)
  await writer.revoke(ticket)
  await assert.rejects(read(),{code:'RESET'})
  console.log({node:process.version,n,pages,references:found.length,firstPageMs,restMs,localMs,trackedMs,afterImportMs})
}
try{await run()}finally{
  for(const store of stores)store.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
