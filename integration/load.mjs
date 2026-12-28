// Two processes, synthetic data only. A checkpoint is the next batch number.
import {fork} from 'node:child_process'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {openCore,version} from 'inquiry-core'
import {openStore} from 'inquiry-core/core/sqlite'

const clock=()=>performance.now()
const open=(path,mode='existing')=>openCore({space:'load',owner:'user',store:openStore({path,mode,timeout:25})})
const say=(key,kind,text,links=[])=>({v:version,key,op:'say',args:{kind,text,links}})
function chunk(index){
  const items=[]
  for(let i=0;i<32;i+=4){
    const prefix='input.'+(index*32+i)
    items.push(say(prefix,'question','Which step matters?'),
      say(prefix+'.b','attempt',i===0 && index%4===0?'根据'.repeat(1750):'first attempt'),
      say(prefix+'.u','use','inspect the attempt',[{as:'about',id:{at:i+1}}]),
      say(prefix+'.a','account','revisit the step',[{as:'responds',id:{at:i}},{as:'basis',id:{at:i+2}}]))
  }
  return items
}
function stats(samples){
  const sorted=samples.slice().sort((a,b)=>a-b)
  const p=q=>+sorted[Math.ceil(q*sorted.length)-1]?.toFixed(3)
  return {n:sorted.length,p50:p(.5),p95:p(.95),p99:p(.99),max:p(1)}
}
async function load({path,ticket,count,pauseMs}){
  const api=open(path)
  const begin=clock(),times=[]
  let i=0,start
  function* batches(){
    for(let j=0;j<count;j++){
      const c=chunk(j)
      start=clock()
      yield c
    }
  }
  try{
    for await(const rows of api.batches(ticket,batches(),{pauseMs})){
      times.push(clock()-start)
      assert.equal(rows.length,32)
      if(++i%3125===0)process.send({written:i*32,seconds:+((clock()-begin)/1000).toFixed(2)})
    }
    process.send({durationMs:clock()-begin,batches:stats(times),peakKiB:process.resourceUsage().maxRSS})
  }finally{await api.close()}
}

async function run(total){
  const pauseMs=Number(process.argv[3]??0)
  assert.ok(Number.isSafeInteger(pauseMs) && pauseMs>=0 && pauseMs<=1000)
  assert.ok([10016,100000,1000000,10000000].includes(total))
  const dir=mkdtempSync(join(tmpdir(),'ic-bulk-'))
  const path=join(dir,'load.db')
  let api,child,exit
  try{
    await open(path,'create').close()
    const db=new DatabaseSync(path)
    try{assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode,'wal')}finally{db.close()}
    api=open(path)
    const ticket=await api.issue({actor:'ai',role:'agent',writer:'import',via:'reader',allowed:['say']})
    const ui=await api.issue({actor:'user',role:'owner',writer:'ui',via:'desk',allowed:['say','read']})
    const port=await api.connect(ui)
    const root=(await api.batch(ui,[say('root','question','initial')]))[0]
    const read=api.track(ui,[root.id])
    await read()
    let report,busy=0,done=false
    const writes=[],reads=[]
    child=fork(new URL(import.meta.url),['worker'],{execArgv:[]})
    exit=new Promise((resolve,reject)=>{
      child.on('message',m=>{if(m.batches)report=m;else console.log(m)})
      child.once('error',reject)
      child.once('exit',code=>{done=true;resolve(code)})
    })
    child.send({path,ticket,count:total/32,pauseMs})
    while(!done){
      await delay(50)
      if(done)break
      const start=clock()
      assert.equal((await read()).items[0].id,root.id)
      reads.push(clock()-start)
      const cmd=say('front.'+writes.length,'experience','in the foreground')
      const then=clock()
      for(let retry=0;;retry++){
        const r=await port(cmd)
        if(r.ok)break
        assert.ok(r.error==='BUSY' && retry<20,r.error)
        busy++
        await delay(5)
      }
      writes.push(clock()-then)
    }
    assert.equal(await exit,0)
    assert.ok(report && writes.length)
    assert.equal((await read()).through,total+1+writes.length)
    await api.close()
    api=open(path)
    const t=clock()
    await api.batch(ticket,chunk(total/32-1))
    const after=(await api.select(ui,[root.id])).through
    assert.equal(after,total+1+writes.length)
    const replayMs=+(clock()-t).toFixed(3)
    await api.close()
    const verify=new DatabaseSync(path,{readOnly:true})
    try{
      const row=verify.prepare('SELECT count(*) AS n FROM ic_receipt').get()
      assert.equal(row.n,after)
      assert.equal(verify.prepare('PRAGMA quick_check').get().quick_check,'ok')
    }finally{verify.close()}
    console.log(JSON.stringify({node:process.version,total,pauseMs,report,busy,reads:stats(reads),writes:stats(writes),
      replayMs,mainMiB:+(statSync(path).size/1048576).toFixed(1),peakKiB:process.resourceUsage().maxRSS}))
  }finally{
    if(child && child.exitCode===null && !child.signalCode){child.kill();await exit}
    await api?.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:4})
  }
}
if(process.argv[2]==='worker' && process.send){
  process.once('message',async input=>{try{await load(input)}finally{process.disconnect()}})
}else await run(Number(process.argv[2]??100000))
