import {copyJSON,requireThat as check} from '../domain/schema.js'

// Each yield is a separate durable boundary for SQLite. The producer owns the
// source checkpoint. It must keep stable keys and replay an uncertain chunk
// verbatim. Never retry STALE, RESET, failed validations or ambiguous delivery.
export async function* chunks(batch,ticket,source,{signal,pauseMs=0}={}){
  check(Number.isSafeInteger(pauseMs) && pauseMs>=0 && pauseMs<=1000)
  signal?.throwIfAborted()
  for await(const input of source){
    signal?.throwIfAborted()
    check(Array.isArray(input) && input.length>0 && input.length<=32)
    const commands=copyJSON(input)
    let committed
    for(let attempt=0;;attempt++){
      signal?.throwIfAborted()
      try{
        committed=await batch(ticket,commands)
        break
      }catch(error){
        if(error.code!=='BUSY' || attempt>=4)throw error
        await new Promise(resolve=>setTimeout(resolve,5*2**attempt))
      }
    }
    yield committed
    // An optional idle interval makes it easier for another process to take
    // the SQLite write lock.
    await new Promise(resolve=>pauseMs?setTimeout(resolve,pauseMs):setImmediate(resolve))
    signal?.throwIfAborted()
  }
}
