// One Node process per local Inquiry instance. Test IPC never opens a listener.
import {openStore as legacy} from './sqlite.mjs'
import * as v4 from './v04.mjs'

let store,api,prepared,local=true
async function dispatch({op,payload:p}){
  if(op==='open'){
    if(p.legacy){
      store=legacy(p.path,p.identity)
      const send=store.bind({...p.grant,active:()=>local})
      api={send,snapshot:()=>v4.snapshot(send),pending:()=>store.pending(p.grant.destination),
        stop:()=>{local=false}}
    }else{
      const {openStore}=await import('./shared-store.mjs')
      const {inquiry}=await import('./inquiry.mjs')
      store=openStore(p.path,p.identity)
      api=inquiry(store,p.ticket,p.policy)
      if(p.adapter){
        const {hostAdapter}=await import('./host-adapter.mjs')
        api.observe=hostAdapter(api.send,p.adapter)
      }
    }
    return process.pid
  }
  if(op==='close'){store?.close();return true}
  if(op==='arm'){prepared=p;return 'ready'}
  if(op==='go'){const run=prepared;prepared=null;return dispatch(run)}
  if(op==='batch'){
    const results=[]
    for(const cmd of p){
      let r,attempt=0
      do{
        if(attempt++)await new Promise(done=>setTimeout(done,10))
        r=await api.send(cmd)
      }while(r.error==='BUSY'&&attempt<8)
      results.push(r.ok?r.result.seq:r.error)
    }
    return results
  }
  if(op==='commitThenExit'){
    const r=await api.send(p)
    // Exit before the caller receives a receipt.
    store.close()
    process.exit(r.ok?0:2)
  }
  return api[op](p)
}
process.on('message',async ({id,op,payload})=>{
  try{process.send({id,value:await dispatch({op,payload})})}
  catch(e){process.send({id,error:e.code??e.message})}
})
process.on('disconnect',()=>{store?.close();process.exit(0)})
