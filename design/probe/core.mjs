// Executable protocol specimen. Memory by default, storage supplied by the trusted host.
// bind() is a trusted host action, never a remotely callable operation.
import {randomUUID} from 'node:crypto'
export const version='0.1'
const reject=code=>{throw Object.assign(new Error(code),{code})}
function check(value,code='INVALID'){if(!value)reject(code)}
const isKey=s=>typeof s==='string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(s)
const text=(s,n=4000)=>typeof s==='string' && s.trim() && s.length<=n
const shape=(o,keys)=>check(o && Object.getPrototypeOf(o)===Object.prototype &&
  Object.keys(o).sort().join(' ' )===keys.split(' ').sort().join(' ') &&
  Object.keys(o).length===keys.split(' ').length && keys.split(' ').every(k=>Object.hasOwn(o,k)))
function canonical(o){
  return JSON.stringify(o,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
    ?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)
}
const writes=['pin','say','judge','amend']
const labels=['experience','intent','difficulty','question','attempt','intervention','reason','use','account','resolution','case','guidance','synthesis','other']
const tuple=(...parts)=>JSON.stringify(parts)
export function lab(){return createLab(version,[])}
export function createLab(version,extraKinds,{storage,pinOwner=false,multi=false}={}){
 const kinds=new Set([...labels,...extraKinds])
 const scopes=new Map()
 return function bind({space,actor,role,via,allowed,writer,originAuthority,active=()=>true}){
  check([space,actor,via].every(isKey)&&['owner','agent','provider','reader'].includes(role))
  if(multi)check(isKey(writer)&&(originAuthority===undefined||isKey(originAuthority)))
  if(!scopes.has(space))scopes.set(space,storage?storage(space):{events:[],origins:new Map(),pins:new Map(),seen:new Map(),heads:new Map(),edits:new Map()})
  const {events,origins,pins,seen,heads,edits}=scopes.get(space)
  const rights=new Set(allowed)
  const ref=id=>{
    const e=storage?events.lookup(id):events.find(x=>x.id===id)
    check(e,'NOT_FOUND')
    return e
  }
  // Any prior event can itself be discussed, including a past judgment.
  function resolve(id){ref(id)}
  function slot(o){
    resolve(o.target)
    if(o.aspect!==null)resolve(o.aspect)
    check(['understand','endorse'].includes(o.axis))
    return tuple(actor,o.target,o.aspect,o.axis)
  }
  function run(cmd){
    check(active(),'DENIED')
    check(cmd?.v===version,'VERSION')
    const {op,args:o}=cmd
    check(rights.has(op),'DENIED')
    if(op==='read'){
      shape(cmd,'v op args');shape(o,'after through limit')
      const {after,limit}=o,through=o.through===null?events.length:o.through
      check([after,limit,through].every(Number.isSafeInteger)&&after>=0&&after<=through&&through<=events.length&&limit>=1&&limit<=100)
      const end=Math.min(through,after+limit)
      return {through,items:events.slice(after,end),next:end===through?null:end}
    }
    if(op==='head'){
      check(role==='owner','DENIED')
      shape(cmd,'v op args');shape(o,'target aspect axis')
      return heads.get(slot(o))??null
    }
    check(writes.includes(op)&&role!=='reader','DENIED')
    shape(cmd,'v op key args')
    check(isKey(cmd.key))
    // A writer survives process restarts. A verified original can cross writers.
    const request=tuple(actor,role,multi?tuple(via,writer):via,cmd.key), body=canonical(cmd)
    const hasOrigin=multi&&op==='say'&&o&&Object.hasOwn(o,'origin')
    if(hasOrigin)check(role==='owner'&&originAuthority&&o.origin?.authority===originAuthority,'DENIED')
    const prior=seen.get(request)
    if(prior){check(prior.body===body,'KEY_REUSED');return prior.result}
    let dest,idx
    function remember(result){seen.set(request,{body,result});return result}
    if(op==='pin'){
      check(role==='provider','DENIED')
      shape(o,'resource revision part label')
      check([o.resource,o.revision,o.part].every(s=>text(s,512))&&text(o.label,200))
      dest=pins;idx=tuple(pinOwner?actor:via,o.resource,o.revision,o.part)
      const existing=pins.get(idx)
      if(existing){check(canonical(existing.args)===canonical(o),'CONFLICT');return remember(existing)}
    }else if(op==='say'){
      check(role==='agent'||role==='owner','DENIED')
      shape(o,hasOrigin?'kind text links origin':'kind text links')
      check(kinds.has(o.kind)&&text(o.text)&&Array.isArray(o.links)&&o.links.length<=32)
      for(const link of o.links){
        shape(link,'as id');check(isKey(link.as)&&isKey(link.id));ref(link.id)
      }
      if(hasOrigin){
        const x=o.origin
        shape(x,'authority source revision part')
        check(o.kind==='experience'&&!o.links.length&&[x.source,x.revision,x.part].every(s=>text(s,512)))
        dest=origins;idx=tuple(actor,x.authority,x.source,x.revision,x.part)
        const priorOrigin=origins.get(idx)
        if(priorOrigin){
          check(canonical(priorOrigin.args)===canonical(o),'ORIGIN_CONFLICT')
          return remember(priorOrigin)
        }
      }
    }else if(op==='judge'){
      check(role==='owner','DENIED')
      shape(o,'target aspect axis value prev')
      check(['yes','no','clear'].includes(o.value))
      dest=heads;idx=slot(o)
      const old=heads.get(idx)
      check((old?.id??null)===o.prev,'STALE')
      check(o.value!=='clear'||(old&&old.args.value!=='clear'))
      for(const target of [o.target,o.aspect].filter(Boolean)){
        if(edits.has(target)&&o.value!=='clear')reject('REVIEW')
      }
    }else{
      shape(o,'original prev change replacement')
      const original=ref(o.original)
      check(original.op==='say'&&original.actor===actor&&original.role===role,'DENIED')
      check(['withdraw','replace'].includes(o.change))
      if(o.change==='withdraw')check(o.replacement===null)
      else{
        const newFact=ref(o.replacement)
        check(newFact.op==='say'&&newFact.actor===actor&&newFact.role===role&&newFact.seq>original.seq&&!edits.has(newFact.id))
      }
      dest=edits;idx=original.id
      check((edits.get(idx)?.id??null)===o.prev,'STALE')
    }
    const event={id:randomUUID(),seq:events.length+1,at:Date.now(),actor,role,via,op,args:o}
    if(version!=='0.1')event.v=version
    if(multi)event.writer=writer
    events.push(event)
    if(dest)dest.set(idx,event)
    return remember(event)
  }
  return input=>{
    try{
      const json=JSON.stringify(input)
      check(json&&Buffer.byteLength(json)<=65536)
      return {v:version,ok:true,result:structuredClone(run(JSON.parse(json)))}
    }catch(e){return {v:version,ok:false,error:e.errcode===5?'BUSY':(e.code==='ERR_SQLITE_ERROR'?'STORAGE':e.code||'INVALID')}}
  }
 }
}
