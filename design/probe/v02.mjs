// Candidate 0.2 only. Existing 0.1 links never gain new meanings by replay.
import {createLab} from './core.mjs'
import {project} from './meaning.mjs'

export const version='0.2'
export const relations=Object.freeze(['sameQuestion','continues','reopens','reframes'])
export const lab=()=>createLab(version,[...relations,'application'])

const ids=(e,as)=>e.args.links.filter(l=>l.as===as).map(l=>l.id)
const kind=(x,kinds)=>x?.op==='say'&&kinds.includes(x.args.kind)
const personal=(x,e)=>x?.role==='owner'&&x.actor===e.actor
const occasions=['experience','attempt','difficulty','question']
const sources=['account','reason','use','attempt']

function validSources(uses,at,byId){
  return uses.length>0&&uses.every(id=>id!==at&&kind(byId.get(id),sources))
}

function applicationTarget(e,byId){
  if(!kind(e,['application']))return
  const at=ids(e,'occasion'),uses=ids(e,'uses')
  if(at.length===1&&kind(byId.get(at[0]),occasions)&&validSources(uses,at[0],byId))return at[0]
}

export function derive(e,byId){
  const k=e.args.kind,self=e.role==='owner'
  if(k==='question')return self?'personal-formulation':'proposed-question'
  if(relations.includes(k)){
    const a=ids(e,'from'),b=ids(e,'to')
    if(a.length!==1||b.length!==1||a[0]===b[0]||
       ![a[0],b[0]].every(id=>byId.get(id)?.op==='say'))return 'incomplete-relation'
    return self?'personal-relation':'proposed-relation'
  }
  if(k==='application')return applicationTarget(e,byId)?'linked-application':'incomplete-application'
  if(k==='resolution'){
    if(!self)return 'attributed-report'
    const at=ids(e,'settles'),by=ids(e,'by'),uses=ids(e,'uses')
    if(!at.length&&!by.length&&!uses.length)return 'personal-report'
    const target=byId.get(at[0])
    if(at.length!==1||!kind(target,occasions)||!personal(target,e))return 'unlinked-report'
    // A single first-person utterance can itself state the application.
    if(uses.length)return !by.length&&validSources(uses,at[0],byId)?'linked-report':'unlinked-report'
    if(!by.length)return 'located-report'
    return by.every(id=>applicationTarget(byId.get(id),byId)===at[0])
      ?'linked-report':'unlinked-report'
  }
  // Keep one target per projected line. Preserve a bundled utterance intact.
  if(k==='account'){
    const qs=ids(e,'responds'),basis=ids(e,'basis'),results=ids(e,'result')
    if(qs.length!==1||!kind(byId.get(qs[0]),['question']))return 'unbound-explanation'
    return basis.length&&results.length&&basis.every(id=>kind(byId.get(id),['reason','use']))&&
      results.every(id=>['say','pin'].includes(byId.get(id)?.op))
        ?'linked-explanation':'partial-explanation'
  }
}

// Requires a complete, ordered, single-space snapshot. The caller owns pagination.
export function inspect(items){
  if(items.some(e=>e.v!==version))throw new Error('VERSION')
  // An objection quotes what was challenged. It does not adopt its premise.
  return project(items,derive,link=>link.as!=='challenges')
}
