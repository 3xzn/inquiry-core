// Fixture contracts only. These are simulated host envelopes, not vendor APIs.
// Assume the adapter has independently verified the author and origin.
import {createHash} from 'node:crypto'
import {version} from './v05.mjs'

export function hostAdapter(send,{format,authority}){
  if(!['direct','relay','local'].includes(format))throw Error('INVALID')
  return envelope=>{
    const source=format==='relay'?envelope.original:envelope
    if(source?.role!=='user'||source.verified!==true)throw Error('DENIED')
    const {thread,id,text,revision}=source
    if(![thread,id,text,revision].every(x=>typeof x==='string'&&x))throw Error('INVALID')
    const ref=JSON.stringify([thread,id])
    const key=createHash('sha256').update(JSON.stringify([authority??null,thread,id,revision,'whole'])).digest('hex')
    // Unknown authority: use local delivery identity only. Never derive identity from text.
    const origin=authority?{authority,source:ref,revision,part:'whole'}:null
    return send({v:version,op:'say',key,args:{kind:'experience',text,links:[],...(origin?{origin}:{})}})
  }
}
