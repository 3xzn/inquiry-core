import {copyJSON,tuple,requireThat as check} from './schema.js'
import {precedence} from './references.js'
import {selectCurrent} from './select.js'

// Existing rows never change within one epoch. Only a correction, a judgment
// replacing a specific prior judgment, or a new opposite ordering can affect
// the selected projection. Unknown or excessive changes force recomputation.
function affected(tx,state,through){
  if(state.through===through)return false
  if(state.through>through || !tx.changes)return true
  const changes=tx.changes(state.through,257)
  if(changes.length>256)return true
  for(const e of changes){
    if(e.op==='amend'){
      if(state.dependencies.has(e.args.original))return true
    }else if(e.op==='judge'){
      if(state.dependencies.has(e.args.prev))return true
    }else if(e.op==='say' && e.args.kind==='precedes'){
      const pair=precedence(e)
      if(pair && state.pairs.has(tuple(pair.right,pair.left)))return true
    }else return true
  }
  return false
}

// One caller-owned reader, bound to one ticket. Keep no raw text between reads.
// Only publish the next state after the read transaction has succeeded.
export function trackedReader(read,ticket,input){
  const ids=copyJSON(input)
  let state
  return async function refresh(){
    let next
    try{
      const result=await read(ticket,tx=>{
        const through=tx.last
        if(!state || affected(tx,state,through)){
          next={}
          const view=selectCurrent(tx,ids,next)
          next.through=through
          next.keys=view.items.map(e=>e.id)
          next.projection=structuredClone({statements:view.statements,heads:view.heads})
          return view
        }
        const items=state.keys.map(id=>tx.get('events',id))
        check(items.every(Boolean),'STORAGE')
        next={...state,through}
        return {partial:true,through,items,...structuredClone(state.projection)}
      })
      state=next
      return result
    }catch(error){
      state=undefined
      throw error
    }
  }
}
