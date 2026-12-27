// One authorized read port. No plugin, teaching policy, model or database imports.
import {createLab} from './core.mjs'
import {project} from './meaning.mjs'
import {derive,relations} from './v02.mjs'

export const version='0.3'
export const lab=()=>createLab(version,[...relations,'application','precedes'])
const slot=e=>JSON.stringify([e.actor,e.args.target,e.args.aspect,e.args.axis])
const ids=(e,as)=>e.args.links.filter(l=>l.as===as).map(l=>l.id)
const fail=code=>{throw Object.assign(new Error(code),{code})}

function interpret(items){
  const heads=new Map(),byId=new Map(),review=new Set()
  for(const e of items){
    byId.set(e.id,e)
    if(e.op==='judge')heads.set(slot(e),e.id)
  }
  const invalid=new Map()
  for(const e of items){
    if(e.op!=='say')continue
    const missing=ids(e,'requiresJudgment').filter(id=>{
      const j=byId.get(id)
      return j?.op!=='judge'||j.args.value==='clear'||heads.get(slot(j))!==id
    })
    if(missing.length){
      review.add(e.id)
      invalid.set(e.id,missing)
    }
  }
  const pairs=new Map()
  function meaning(e,index){
    if(e.args.kind!=='precedes')return derive(e,index)
    const from=ids(e,'from'),to=ids(e,'to')
    if(from.length!==1||to.length!==1||from[0]===to[0]||
      [from[0],to[0]].some(id=>index.get(id)?.op!=='say'))return 'incomplete-order'
    const key=JSON.stringify([from[0],to[0]])
    if(!pairs.has(key))pairs.set(key,[])
    pairs.get(key).push(e.id)
    return e.role==='owner'?'personal-order':'proposed-order'
  }
  const statements=project(items,meaning,l=>l.as!=='challenges',review)
  for(const row of statements){
    if(row.status==='review'&&invalid.has(row.id))row.invalidJudgments=invalid.get(row.id)
    if(['personal-order','proposed-order'].includes(row.status)){
      const e=byId.get(row.id)
      const reverse=JSON.stringify([ids(e,'to')[0],ids(e,'from')[0]])
      row.opposite=pairs.get(reverse)??[]
    }
  }
  return {statements,heads:[...heads.values()]}
}

// through is fixed by the first read. Never splice live head() into this result.
// Completeness relies on the authorized port honoring the read contract.
export const snapshot=(port,options)=>readSnapshot(version,port,options)
export async function readSnapshot(version,port,{through=null,limit=100}={}){
  const items=[],seen=new Set()
  let after=0
  for(;;){
    const response=await port({v:version,op:'read',args:{after,through,limit}})
    if(response?.v!==version)fail('VERSION')
    if(!response.ok)fail(response.error)
    const page=response.result
    if(!Number.isSafeInteger(page?.through)||page.through<after||
       (through!==null&&page.through!==through)||!Array.isArray(page.items)||
       page.items.length>limit)fail('INVALID_SNAPSHOT')
    through=page.through
    let last=after
    for(const e of page.items){
      if(e.v!==version)fail('VERSION')
      if(!Number.isSafeInteger(e.seq)||e.seq<=last||e.seq>through||seen.has(e.id))fail('INVALID_SNAPSHOT')
      seen.add(e.id)
      items.push(e)
      last=e.seq
    }
    if(page.next===null)break
    if(page.next!==last||last<=after||last>=through)fail('INVALID_SNAPSHOT')
    after=last
  }
  return {through,items,...interpret(items)}
}
