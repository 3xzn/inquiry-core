import {version, tuple, position, isKey, whole, requireThat as check} from './schema.js'

export function indexKey(e) {
  const a=e.args,o=a.origin
  if (e.op==='judge') return ['heads',position(e.actor,a)]
  if (e.op==='amend') return ['edits',a.original]
  if (e.op==='pin') return ['pins',tuple(e.actor,a.resource,a.revision,a.part)]
  if (o) return ['origins',tuple(e.actor,o.authority,o.source,o.revision,o.part)]
}
function lookup(tx,id) {
  const event = tx.get('events',id)
  check(event,'NOT_FOUND')
  return event
}
function pointed(tx,args) {
  lookup(tx,args.target)
  if (args.aspect !== null) lookup(tx,args.aspect)
}
export function query(tx,grant,{op,args}) {
  if (op === 'head') {
    pointed(tx,args)
    return tx.get('heads',position(grant.actor,args)) ?? null
  }
  const through = args.through ?? tx.last
  check(args.after <= through && through <= tx.last)
  const page = tx.page(args.after,through,args.limit+1)
  const items = page.slice(0,args.limit)
  return {through,items,next:page.length > args.limit ? items.at(-1).seq : null}
}

// The transaction view is scoped to one space. Produce a change set, without
// mutating it. A receipt can point at an earlier event without appending one.
export function decide(tx,g,{cmd,body},metadata) {
  const {actor,role,via,writer} = g
  const {op,args:a,key} = cmd
  const request = tuple(actor,role,via,writer,key)
  const prior = tx.get('receipts',request)
  if (prior) {
    check(prior.body === body,'KEY_REUSED')
    return {result:prior.result}
  }
  const receipt = result => [request,{body,result}]
  const [index,id]=indexKey({actor,op,args:a}) ?? []
  if (op === 'say') {
    for (const link of a.links) lookup(tx,link.id)
  } else if (op === 'judge') {
    pointed(tx,a)
    const old = tx.get(index,id)
    check((old?.id ?? null) === a.prev,'STALE')
    if (a.value === 'clear') check(old ? old.args.value !== 'clear' : tx.canClear?.(a))
    else check(!tx.get('edits',a.target) && !tx.get('edits',a.aspect),'REVIEW')
  } else if (op === 'amend') {
    const own = e => e.op === 'say' && e.actor === actor && e.role === role
    const original = lookup(tx,a.original)
    check(own(original),'DENIED')
    check((tx.get(index,id)?.id ?? null) === a.prev,'STALE')
    if (a.replacement) {
      const next = lookup(tx,a.replacement)
      check(own(next),'DENIED')
      check(next.seq > original.seq && !tx.get(index,next.id))
    }
  }
  if (index === 'pins' || index === 'origins') {
    const existing = tx.get(index,id)
    if (existing) {
      check(JSON.stringify(existing.args) === JSON.stringify(a),index === 'pins' ? 'CONFLICT' : 'ORIGIN_CONFLICT')
      return {result:existing, receipt:receipt(existing)}
    }
  }
  const stamp = metadata()
  check(isKey(stamp.id) && !tx.get('events',stamp.id) && whole(stamp.at) && whole(tx.last+1),'STORAGE')
  const event = {v:version,id:stamp.id,seq:tx.last+1,at:stamp.at,actor,role,via,writer,op,args:a}
  return {result:event,append:event,index:index && [index,id],receipt:receipt(event)}
}
