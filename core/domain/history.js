import {copyJSON,requireThat as check,validateArgs,isKey,text,whole} from './schema.js'

// Public filters are exact and conjunctive. Never infer issuer, source type
// or authorship from matching text. The clock need not be monotone.
export const columns={
  actor:'actor',via:'via',writer:'writer',since:'at',until:'at',
  resource:'args.resource',authority:'args.origin.authority',source:'args.origin.source'
}
export function history(tx,input,page){
  const filter=copyJSON(input),args=copyJSON(page)
  validateArgs('read',args)
  check(filter && typeof filter==='object' && !Array.isArray(filter))
  for(const [key,value] of Object.entries(filter)){
    check(Object.hasOwn(columns,key) || key==='revision')
    if(key==='since' || key==='until')check(whole(value))
    else if(['resource','source','revision'].includes(key))check(text(value,512))
    else check(isKey(value))
  }
  check(!(filter.resource && (filter.authority || filter.source)))
  if(filter.since!==undefined && filter.until!==undefined)check(filter.since<=filter.until)
  const last=tx.last,through=args.through??last
  check(args.after<=through && through<=last)
  const items=tx.history(filter,args.after,through,args.limit+1)
  const more=items.length>args.limit
  if(more)items.pop()
  return {through,items,next:more?items.at(-1).seq:null}
}

export function matches(e,f){
  for(const [key,value] of Object.entries(f)){
    if(key==='since'){if(e.at<value)return false}
    else if(key==='until'){if(e.at>=value)return false}
    else if(key==='revision'){
      if((e.args.revision??e.args.origin?.revision)!==value)return false
    }else if(columns[key].split('.').reduce((v,k)=>v?.[k],e)!==value)return false
  }
  return true
}
