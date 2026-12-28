import {requireThat as check,tuple} from '../domain/schema.js'
import {matches} from '../domain/history.js'
import {precedence,refs} from '../domain/references.js'

function page(rows,after,count){
  let low=0,high=rows.length
  while(low<high){
    const m=Math.floor((low+high)/2)
    if(rows[m].seq<=after)low=m+1
    else high=m
  }
  return rows.slice(low,low+count)
}

// One private study space. Callbacks are synchronous. No state changes until
// validation and decision have both returned. No external callbacks during apply.
export function memoryStore() {
  const log=[],changes=[]
  const reverse=new Map(),pairs=new Map()
  const maps = Object.fromEntries(['events','receipts','origins','pins','heads','edits','tickets','bindings']
    .map(key=>[key,new Map()]))
  let busy=false, closed=false
  const tx = {
    history(filter,after,through,count){
      const items=[]
      // This store has no deletion or gaps, so after is the next array offset.
      for(let i=after;i<through && items.length<count;i++){
        if(matches(log[i],filter))items.push(log[i])
      }
      return items
    },
    referrers(ref,after,through,count){
      const bucket=reverse.get(ref)
      if(!bucket)return []
      const ids=bucket.sorted??=Array.from(bucket.ids).sort()
      let lo=0,hi=ids.length
      while(lo<hi){
        const mid=Math.floor((lo+hi)/2)
        if(ids[mid]<=after)lo=mid+1
        else hi=mid
      }
      const page=[]
      for(let i=lo;i<ids.length && page.length<count;i++){
        if(maps.events.get(ids[i]).seq<=through)page.push(ids[i])
      }
      return page
    },
    precedences:(left,right)=>pairs.get(tuple(left,right)) ?? [],
    get last() {return log.at(-1)?.seq ?? 0},
    get: (map,id) => maps[map].get(id),
    changes:(after,count)=>page(changes,after,count),
    page:(after,through,count)=>page(log,after,count).filter(e=>e.seq<=through)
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
      if(append.op==='amend' || (append.op==='judge' && append.args.prev!==null) ||
        append.args.kind==='precedes')changes.push(append)
      const pair=precedence(append)
      if(pair){
        if(!pairs.has(pair.key))pairs.set(pair.key,[])
        pairs.get(pair.key).push(append)
      }
      for(const id of refs(append)){
        if(!reverse.has(id))reverse.set(id,{ids:new Set()})
        const bucket=reverse.get(id)
        bucket.ids.add(append.id)
        bucket.sorted=null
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
      if(write==='batch')changes.batch.forEach(apply)
      else if(write)apply(changes)
      return result
    } finally {busy=false}
  }
  return {
    readTx: fn=>run(fn,false), writeTx: fn=>run(fn,true),
    batchTx: fn=>run(fn,'batch'),
    close() {
      check(!busy,'BUSY')
      closed=true
      log.length=0
      changes.length=0
      reverse.clear()
      pairs.clear()
      for (const map of Object.values(maps)) map.clear()
    }
  }
}
