import {copyJSON,requireThat as check,shape,validate,whole,writes} from './schema.js'
import {decide} from './commands.js'

// Only resolve references in positions that already accept event ids. Receipts
// and the log contain ordinary 0.6 commands with durable ids, never offsets.
function resolve(cmd,results){
  function replace(obj,key){
    const ref=obj?.[key]
    if(ref===null || typeof ref!=='object')return
    shape(ref,'at')
    check(whole(ref.at) && ref.at<results.length)
    obj[key]=results[ref.at].id
  }
  const a=cmd.args
  if(cmd.op==='say' && Array.isArray(a?.links)){
    for(const link of a.links)replace(link,'id')
  }
  if(cmd.op==='judge')for(const key of ['target','aspect','prev'])replace(a,key)
  if(cmd.op==='amend')for(const key of ['original','replacement','prev'])replace(a,key)
}

// Stage a bounded set of decisions without copying existing history. The only
// consulted mutable keys are events and indexKey entries. Receipt keys cannot
// repeat in one batch. No observable side effects until all decisions pass.
export function planBatch(tx,grant,input,metadata){
  check(Array.isArray(input) && input.length>0 && input.length<=32)
  const commands=copyJSON(input)
  const staged=new Map(),keys=new Set(),batch=[],result=[]
  function put(map,key,value){
    if(!staged.has(map))staged.set(map,new Map())
    staged.get(map).set(key,value)
  }
  const view={
    last:tx.last,
    get:(map,key)=>staged.get(map)?.get(key) ?? tx.get(map,key),
    canClear:a=>tx.canClear?.(a)
  }
  for(const cmd of commands){
    check(cmd && writes.includes(cmd.op) && !keys.has(cmd.key))
    keys.add(cmd.key)
    resolve(cmd,result)
    const request=validate(cmd,grant)
    const change=decide(view,grant,request,metadata)
    if(change.append){
      view.last=change.append.seq
      put('events',change.append.id,change.append)
      if(change.index)put(...change.index,change.append)
    }
    batch.push({...change,ticket:grant.ticket})
    result.push(change.result)
  }
  return {batch,result}
}
