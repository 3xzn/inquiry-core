// Reads ONE complete authorized snapshot. Checks attestation and structure only.
// A secondhand account remains secondhand regardless of link count.
export function inspect(items){
  if(items.some(e=>e.v!==undefined))throw new Error('VERSION')
  return project(items)
}
export function project(items,derive,depends=()=>true,review=[]){
  const byId=new Map(items.map(e=>[e.id,e]))
  const edited=new Set(items.filter(e=>e.op==='amend').map(e=>e.args.original))
  const seen=new Set(),stale=new Set([...edited,...review])
  for(const e of items){
    const refs=e.op==='say'?e.args.links.filter(depends).map(l=>l.id)
      :e.op==='judge'?[e.args.target,e.args.aspect].filter(Boolean):[]
    if(refs.some(id=>!seen.has(id)||stale.has(id)))stale.add(e.id)
    seen.add(e.id)
  }
  return items.filter(e=>e.op==='say').map(e=>{
    const {kind,links}=e.args
    const self=e.role==='owner'
    const matches=(as,kinds,personal=false)=>links.some(l=>{
      const x=byId.get(l.id)
      return l.as===as&&x?.op==='say'&&kinds.includes(x.args.kind)&&
        (!personal||(x.role==='owner'&&x.actor===e.actor))
    })
    const target=as=>links.some(l=>l.as===as&&['pin','say'].includes(byId.get(l.id)?.op))
    const result=status=>({id:e.id,status})
    if(edited.has(e.id))return result('historical')
    if(stale.has(e.id))return result('review')
    const status=derive?.(e,byId)
    if(status)return result(status)
    switch(kind){
      case 'question':
        return result(self?'asked':'proposed-question')
      case 'account':
        if(!matches('responds',['question']))return result('unbound-explanation')
        return result(matches('basis',['reason','use'])&&target('result')?'linked-explanation':'partial-explanation')
      case 'resolution': {
        // An existing solution to Q2 may be reused for Q1. Require a new
        // explicit application to Q1, without silently transferring closure.
        const questions=links.filter(l=>l.as==='settles')
        const grounds=links.filter(l=>l.as==='by')
        const same=questions.length===1&&grounds.length>0&&grounds.every(l=>{
          const x=byId.get(l.id)
          return x?.op==='say'&&['account','attempt','reason'].includes(x.args.kind)&&
            x.args.links.some(r=>r.as==='responds'&&r.id===questions[0].id)
        })
        return result(self&&same&&matches('settles',['question'],true)
          ?'self-reported-resolution':'unverified-resolution')
      }
      case 'case':
        return result(matches('intervention',['intervention'])&&target('condition')&&
          matches('response',['attempt','experience','resolution'])?'case-description':'incomplete-case')
      case 'guidance':
        if(!target('scope'))return result('unspecified-scope')
        return result(self?'personal-request':matches('evidence',['case','experience','attempt'])?'suggestion':'unsupported-suggestion')
      case 'synthesis':
        return result(self?'personal-synthesis':'annotation')
      default:return result('recorded')
    }
  })
}
