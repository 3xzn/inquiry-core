import {copyJSON,isKey,position,requireThat as check} from './schema.js'
import {project} from './project.js'
import {precedence} from './references.js'

// The caller already has full read permission. Restrict the returned rows, not
// the evidence used to decide their current status. No historical cuts here.
export function selectCurrent(tx,input,watch) {
  const ids=copyJSON(input)
  check(Array.isArray(ids) && ids.length>0 && ids.length<=32 && ids.every(isKey))
  const wanted=new Set(ids)
  const pending=new Set(wanted), context=new Map(), scanned=new Set()
  let remaining=10000
  function include(e) {
    if(e && !context.has(e.id)){
      check(--remaining>=0,'LIMIT')
      context.set(e.id,e)
    }
  }
  // Set iteration also visits newly added dependencies. Keep the worklist
  // separate: a head found via an index may be requested in its own right.
  for(const id of pending){
    const e=context.get(id) ?? tx.get('events',id)
    check(e,'NOT_FOUND')
    include(e)
    const a=e.args
    if(e.op==='say'){
      include(tx.get('edits',id))
      for(const link of a.links)pending.add(link.id)
      // An opposite claim can arrive later and need not reference this claim.
      // Only endpoints affect pair matching. Its other fields are never returned.
      if(wanted.has(id) && a.kind==='precedes'){
        const pair=precedence(e)
        if(pair && !scanned.has(pair.key)){
          scanned.add(pair.key)
          for(const other of tx.precedences(pair.right,pair.left)){
            const match=precedence(other)
            if(match?.left===pair.right && match.right===pair.left)include(other)
          }
        }
      }
    }else if(e.op==='judge'){
      include(tx.get('heads',position(e.actor,a)))
      pending.add(a.target)
      if(a.aspect!==null)pending.add(a.aspect)
    }
  }
  if(watch){
    watch.dependencies=pending
    watch.pairs=scanned
  }
  const events=[...context.values()].sort((a,b)=>a.seq-b.seq)
  const {heads,statements}=project(events)
  const selected=e=>wanted.has(e.id)
  return {partial:true,through:tx.last,items:events.filter(selected),
    heads:heads.filter(id=>wanted.has(id)),statements:statements.filter(selected)}
}
