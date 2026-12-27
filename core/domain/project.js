import {requirements, extension, isRelation, position, tuple} from './schema.js'

function group(links) {
  const grouped=new Map()
  for (const {as,id} of links) {
    if (!grouped.has(as)) grouped.set(as,new Set())
    grouped.get(as).add(id)
  }
  return as=>[...(grouped.get(as) ?? [])]
}
const intersects = (a,b)=>a.some(id=>b.includes(id))
const sameSet = (a,b)=>a.length===b.length && a.every(id=>b.includes(id))
const unique = values=>[...new Set(values)]

function describe(event,ids,applications) {
  const {id,role,args:{kind,links}}=event
  const required=kind==='guidance' && role==='agent'
    ? ['scope','action','evidence'] : requirements.get(kind) ?? []
  const missing=required.filter(as=>!ids(as).length)
  const issues=[], matchedBy=[], unmatchedBy=[]
  if (isRelation(kind)) {
    const a=ids('from'), b=ids('to')
    if (a.length>1 || b.length>1 || intersects(a,b)) issues.push('ENDPOINT')
  }
  if (kind==='application') {
    if (intersects(ids('occasion'),ids('uses'))) issues.push('SELF_USE')
    if (!missing.length && !issues.length) applications.set(id,ids('occasion'))
  }
  if (kind==='resolution') {
    const occasions=ids('occasion')
    if (ids('by').length && !occasions.length) issues.push('NO_OCCASION')
    for (const ref of ids('by')) {
      const match=occasions.length && sameSet(occasions,applications.get(ref) ?? [])
      if (match) matchedBy.push(ref)
      else unmatchedBy.push(ref)
    }
    if (unmatchedBy.length) issues.push('MISMATCH')
  }
  const unknown=unique([kind,...links.map(l=>l.as)].filter(extension))
  return {id,role,kind,missing,issues,matchedBy,unmatchedBy,unknown,opposite:[]}
}

// First establish the cut's exact heads and amendments. All links point backwards,
// so the second pass needs neither recursion nor a global "understood" flag.
export function project(items) {
  const edited=new Set(), latest=new Map()
  for (const e of items) {
    if (e.op==='amend') edited.add(e.args.original)
    if (e.op==='judge') latest.set(position(e.actor,e.args),e.id)
  }
  const statements=[],heads=[],applications=new Map(),pairs=new Map()
  const unavailable=new Set(edited), sayings=new Set(), validJudgments=new Set()
  for (const e of items) {
    const {id,args:a}=e
    if (e.op==='judge') {
      const current=latest.get(position(e.actor,a))===id
      if (current) heads.push(id)
      if (current && a.value!=='clear' && !unavailable.has(a.target) && !unavailable.has(a.aspect)) {
        validJudgments.add(id)
      } else unavailable.add(id)
    }
    if (e.op!=='say') continue
    const ids=group(a.links)
    const row=describe(e,ids,applications)
    row.historical=edited.has(id)
    row.changed=unique(a.links.filter(l=>unavailable.has(l.id)).map(l=>l.id))
    row.review=unique(a.links.filter(l=>
      (l.as==='dependsOn' && (!sayings.has(l.id) || unavailable.has(l.id))) ||
      (l.as==='requiresJudgment' && !validJudgments.has(l.id))
    ).map(l=>l.id))
    if (row.review.length) unavailable.add(id)
    sayings.add(id)
    if (row.kind==='precedes' && !row.missing.length && !row.issues.length) {
      const left=ids('from')[0], right=ids('to')[0]
      const key=tuple(left,right), reverse=tuple(right,left)
      if (!pairs.has(key)) pairs.set(key,[])
      if (!pairs.has(reverse)) pairs.set(reverse,[])
      pairs.get(key).push(id)
      row.opposite=pairs.get(reverse)
    }
    statements.push(row)
  }
  return {heads,statements}
}

// Return complete accounts, including other questions and joint grounds.
export function explanationsFor(view,question) {
  return view.items.filter(e=>e.op==='say' && e.args.kind==='account' &&
    e.args.links.some(link=>link.as==='responds' && link.id===question))
}
