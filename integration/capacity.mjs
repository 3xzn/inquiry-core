// Read-capacity experiment only. Expand a valid seed with SQL in a fresh
// fixture; this is not a write-throughput test and never accepts a file path.
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,statfsSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {openCore,version} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'

const count=Number(process.argv[2]??100000)
assert.ok([100000,1000000,10000000].includes(count))
const fs=statfsSync(tmpdir())
assert.ok(fs.bavail*fs.bsize>count*1200+2**30,'Not enough space for a disposable copy')
const dir=mkdtempSync(join(tmpdir(),'ic-capacity-'))
const path=join(dir,'temp.db')
const now=()=>performance.now()
const id=n=>'s'+String(n).padStart(8,'0')
const say=n=>({v:version,op:'say',key:id(n),args:{kind:'experience',text:'Synthetic observation',links:[]}})
const connect=mode=>openCore({space:'demo',owner:'me',newId:()=>id(1),clock:()=>1,store:openStore({path,mode})})
async function seed(){
  const api=connect('create')
  try{
    const ticket=await api.issue({actor:'me',role:'owner',via:'host',writer:'one',allowed:['say','read']})
    await api.batch(ticket,[say(1)])
    return ticket
  }finally{await api.close()}
}
function expand(){
  const db=new DatabaseSync(path)
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL')
    const insert=db.prepare(`WITH RECURSIVE lines(n) AS
      (SELECT ? UNION ALL SELECT n+1 FROM lines WHERE n<?)
      INSERT INTO ic_log SELECT n,printf('s%08d',n),space,protocol,
        json_set(body,'$.seq',n,'$.at',n,'$.id',printf('s%08d',n))
        FROM lines CROSS JOIN ic_log WHERE seq=1`)
    const receipts=db.prepare(`INSERT INTO ic_receipt
      SELECT replace(r.k,'s00000001',l.id),replace(r.body,'s00000001',l.id),l.id
      FROM ic_receipt r CROSS JOIN ic_log l
      WHERE r.k=? AND l.seq BETWEEN ? AND ?`)
    const key=db.prepare('SELECT k FROM ic_receipt').get().k
    for(let high=10000;high<=count;high+=10000){
      const low=Math.max(2,high-9999)
      db.exec('BEGIN IMMEDIATE')
      insert.run(low,high)
      receipts.run(key,low,high)
      db.exec('COMMIT')
      if(high%1000000===0)console.log({rows:high})
    }
    assert.equal(db.prepare('SELECT count(*) n FROM ic_log').get().n,count)
    assert.equal(db.prepare('SELECT count(*) n FROM ic_receipt').get().n,count)
  }finally{db.close()}
}
async function median(fn){
  const times=[]
  for(let i=0;i<51;i++){
    const start=now()
    await fn()
    times.push(now()-start)
  }
  return +times.sort((a,b)=>a-b)[25].toFixed(3)
}
try{
  const ticket=await seed()
  expand()
  const api=openCore({space:'demo',owner:'me',store:openStore({path,mode:'existing'})})
  try{
    const ids=[id(1),id(count/2),id(count)]
    const port=await api.connect(ticket)
    const refresh=api.track(ticket,ids)
    const selected=await refresh()
    assert.equal(selected.through,count)
    assert.deepEqual(selected.items.map(e=>e.id),ids)
    assert.deepEqual(await api.batch(ticket,[say(1),say(count/2),say(count)]),selected.items)
    const localMs=await median(()=>api.select(ticket,ids))
    const trackMs=await median(refresh)
    const tailMs=await median(async()=>{
      const r=await port({op:'read',v:version,args:{after:count-100,through:null,limit:100}})
      assert.equal(r.result.items.length,100)
    })
    const [one]=await api.batch(ticket,[say(count+1)])
    assert.equal(one.seq,count+1)
    assert.equal((await refresh()).through,one.seq)
    console.log({count,localMs,trackMs,tailMs,peakKiB:process.resourceUsage().maxRSS,
      mainMiB:+(statSync(path).size/1048576).toFixed(1)})
  }finally{await api.close()}
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:4})}
