// Inquiry host experiment, deliberately outside the standalone package manifest.
// Only trusted host code installs services and binds policy. Consumers receive api only.
import {snapshot,version} from './v04.mjs'

export {services as platform} from './services.mjs'
const deny=code=>{throw Error(code)}

// Explicit disclosure by the host. No graph expansion, raw log, learning profile,
// private IDs, participant names, session identifiers or global sequence.
export function studyView(port,read=snapshot){
  const safe=new Set(['question','reason','account','sameQuestion','reframes','continues','reopens'])
  return ({grant})=>{
    const aliases=new Map(Object.entries(grant).map(([alias,id])=>[id,alias]))
    if(aliases.size!==Object.keys(grant).length)deny('INVALID')
    return async ()=>{
      const {items,statements}=await read(port)
      const statuses=new Map(statements.map(s=>[s.id,s.status]))
      const rows=items.filter(e=>aliases.has(e.id)&&e.op==='say'&&safe.has(e.args.kind)
        &&!['review','historical'].includes(statuses.get(e.id)))
      const visible=new Set(rows.map(e=>e.id))
      return {version:1,partial:true,items:rows.map(e=>({
        key:aliases.get(e.id),kind:e.args.kind,speaker:e.role,text:e.args.text,
        links:e.args.links.filter(l=>visible.has(l.id)&&
          ['from','to','basis','responds','result','about'].includes(l.as))
          .map(l=>({as:l.as,key:aliases.get(l.id)}))
      }))}
    }
  }
}

// A companion can only retrieve explicitly approved marks. The host handles
// authenticated gestures separately. It never hands out owner or bind.
export function feedbackBridge(store,{owner,space,via,destination,targets}){
  let live=true
  const p=store.bind({actor:owner,space,via,destination,role:'owner',allowed:['judge','read'],active:()=>live})
  return bindFeedback(p,{owner,targets,version,snapshot,onClose:()=>{live=false;store.cancel(destination)}})
}

export function bindFeedback(p,{owner,targets,version,snapshot,onClose}){
  let live=true
  const targetMap=new Map(Object.entries(targets))
  const run=cmd=>{
    if(!live)deny('DENIED')
    const r=p({v:version,...cmd})
    if(!r.ok)deny(r.error)
    return r.result
  }
  const slot=(local,axis)=>{
    if(!targetMap.has(local))deny('NOT_FOUND')
    return {target:targetMap.get(local),axis,aspect:null}
  }
  async function marks(){
    const {items,heads}=await snapshot(p)
    if(!live)deny('REVOKED')
    const ids=new Set(heads)
    const current=new Map(items.filter(e=>ids.has(e.id)&&e.actor===owner&&e.args.aspect===null)
      .map(e=>[e.args.target+'|'+e.args.axis,e]))
    const entries=[]
    for(const local of targetMap.keys()){
      const axes={}
      for(const axis of ['understand','endorse']){
        const j=current.get(targetMap.get(local)+'|'+axis)
        if(j)axes[axis]={value:j.args.value,prev:j.id}
      }
      entries.push([local,axes])
    }
    return Object.fromEntries(entries)
  }
  function gesture({key,local,axis,value,prev}){
    return run({op:'judge',key,args:{...slot(local,axis),value,prev}}).id
  }
  function close(){
    if(live){live=false;onClose()}
  }
  return {marks,gesture,close}
}
