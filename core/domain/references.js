import {copyJSON,isKey,requireThat as check,shape,whole,tuple} from './schema.js'

// These are the ordered endpoints already persisted in ic_link.
export function refs(e) {
  const a=e.args
  if (e.op==='say') return a.links.map(l=>l.id)
  return [a.target,a.aspect,a.original,a.replacement,a.prev].filter(Boolean)
}

// Keep repeated links in the event, but match just one unambiguous pair.
export function precedence(e){
  if(e.op!=='say' || e.args.kind!=='precedes')return
  const endpoints=as=>new Set(e.args.links.filter(l=>l.as===as).map(l=>l.id))
  const from=endpoints('from'),to=endpoints('to')
  if(from.size!==1 || to.size!==1)return
  const [left]=from,[right]=to
  if(left!==right)return {left,right,key:tuple(left,right)}
}

// Keyset pagination in ASCII id order. The log sequence is the time boundary,
// never the ordering key. An event that cites the target twice appears once.
export function referrers(tx,id,input){
  const args=copyJSON(input)
  shape(args,'after through limit')
  const {after,limit}=args
  check(isKey(id) && (after===null || isKey(after)) && whole(limit) && limit>=1 && limit<=100)
  const last=tx.last
  const through=args.through===null?last:args.through
  check(whole(through) && through<=last && (after===null || args.through!==null))
  const target=tx.get('events',id)
  check(target && target.seq<=through,'NOT_FOUND')
  const ids=tx.referrers(id,after??'',through,limit+1)
  const more=ids.length>limit
  if(more)ids.pop()
  return {through,ids,next:more?ids.at(-1):null}
}
