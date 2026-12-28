import {requireThat as check} from '../domain/schema.js'

// One private study space. Callbacks are synchronous. No state changes until
// validation and decision have both returned. No external callbacks during apply.
export function memoryStore() {
  const log = []
  const precedences=new Map()
  const maps = Object.fromEntries(['events','receipts','origins','pins','heads','edits','tickets','bindings']
    .map(key=>[key,new Map()]))
  let busy=false, closed=false
  const tx = {
    precedences:ref=>precedences.get(ref) ?? [],
    get last() {return log.at(-1)?.seq ?? 0},
    get: (map,id) => maps[map].get(id),
    page(after,through,count) {
      let low=0, high=log.length
      while (low < high) {
        const m=Math.floor((low+high)/2)
        if (log[m].seq <= after) low=m+1
        else high=m
      }
      return log.slice(low,low+count).filter(e=>e.seq <= through)
    }
  }
  function apply({grant,remove,append,index,receipt}) {
    if (remove) {
      const active = maps.tickets.get(remove)
      if (active) maps.bindings.delete(active.group)
      maps.tickets.delete(remove)
    }
    if (grant) {
      maps.tickets.set(grant.ticket,grant)
      maps.bindings.set(grant.group,grant.ticket)
    }
    if (append) {
      log.push(append)
      if(append.op==='say' && append.args.kind==='precedes'){
        for(const {id} of append.args.links){
          if(!precedences.has(id))precedences.set(id,new Set())
          precedences.get(id).add(append)
        }
      }
      maps.events.set(append.id,append)
      if (index) maps[index[0]].set(index[1],append)
    }
    if (receipt) maps.receipts.set(...receipt)
  }
  function run(fn,write) {
    check(!closed,'RESET')
    check(!busy,'BUSY')
    busy=true
    try {
      const changes=fn(tx)
      const result=structuredClone(changes.result)
      if (write) apply(changes)
      return result
    } finally {busy=false}
  }
  return {
    readTx: fn=>run(fn,false), writeTx: fn=>run(fn,true),
    close() {
      check(!busy,'BUSY')
      closed=true
      log.length=0
      precedences.clear()
      for (const map of Object.values(maps)) map.clear()
    }
  }
}
