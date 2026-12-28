// Run explicitly with a trusted INQUIRY_PLUGIN_DIR. Never accepts a database path.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {isAbsolute,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {openCore,snapshot,version} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'

const plugin=process.env.INQUIRY_PLUGIN_DIR
assert.ok(plugin && isAbsolute(plugin),'Set INQUIRY_PLUGIN_DIR to the absolute path of dsh-inquiry')
const {shareStudy}=await import(pathToFileURL(join(plugin,'core-study.js')))
const size=Number(process.argv[2] ?? 10000)
const mode=process.argv[3] ?? 'wal'
assert.ok([1000,10000,100000].includes(size) && ['wal','default'].includes(mode))
const dir=mkdtempSync(join(tmpdir(),'inquiry-scale-'))
const path=join(dir,'scale.db')
const now=()=>performance.now()
async function median(fn,count){
  await fn()
  const samples=[]
  for(let i=0;i<count;i++){
    const start=now()
    await fn()
    samples.push(now()-start)
  }
  return +samples.sort((a,b)=>a-b)[Math.floor(count/2)].toFixed(3)
}
async function measure(api){
  async function client(role,actor,via,allowed){
    const ticket=await api.issue({actor,role,via,writer:via,allowed})
    return {ticket,port:await api.connect(ticket)}
  }
  const {port:book}=await client('provider','books','reader',['pin'])
  const {port:ai}=await client('agent','ai','reader',['say'])
  const {port,ticket}=await client('owner','me','dsh',['judge','read','head'])
  let n=0,aliases,position
  async function write(send,op,args){
    const r=await send({v:version,key:'k'+(++n),op,args})
    assert.ok(r.ok,r.error)
    return r.result.id
  }
  for(const end of [1000,10000,100000]){
    if(end>size)break
    const start=now(),previous=n
    while(n<end){
      const pin=await write(book,'pin',{resource:'book'+Math.floor(n/500),revision:'v1',part:'s'+n,label:'source passage'})
      const question=await write(ai,'say',{kind:'question',text:'What is the condition for this example to hold?',links:[]})
      const basis=await write(ai,'say',{kind:'use',text:'Use this passage for the next explanation',links:[{as:'about',id:pin}]})
      const account=await write(ai,'say',{kind:'account',text:'Explanation about this example in light of the cited passage',
        links:[{as:'responds',id:question},{as:'basis',id:basis}]})
      aliases??={question,basis,account}
      position={target:account,aspect:null,axis:'understand'}
      await write(port,'judge',{...position,value:'yes',prev:null})
    }
    const seconds=+((now()-start)/1000).toFixed(2)
    const options={port,aliases,authorized:()=>true}
    const full=shareStudy({...options,snapshot})
    const ids=Object.values(aliases)
    const local=shareStudy({...options,snapshot:()=>api.select(ticket,ids)})
    const expected=await full()
    assert.equal(expected.items.length,3)
    assert.deepEqual(await local(),expected)
    const headMs=await median(async()=>assert.ok((await port({v:version,op:'head',args:position})).result),101)
    const fullMs=await median(full,5)
    const localMs=await median(local,101)
    console.log({n,added:n-previous,seconds,headMs,fullMs,localMs,mainMiB:+(statSync(path).size/1048576).toFixed(1)})
  }
}
try{
  console.log({node:process.version,platform:process.platform,mode,size})
  openStore({path,mode:'create'}).close()
  if(mode==='wal'){
    const db=new DatabaseSync(path)
    try{assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode,'wal')}
    finally{db.close()}
  }
  const store=openStore({path,mode:'existing'})
  try{await measure(openCore({owner:'me',space:'demo',store}))}finally{store.close()}
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:4})}
