// One trusted Inquiry instance. Adapters supply verified input; consumers never get send.
import {snapshot,version} from './v05.mjs'
import {platform,studyView,bindFeedback} from './platform.mjs'
import {randomUUID} from 'node:crypto'

export function inquiry(store,ticket,policy={}){
  const channel=store.connect(ticket)
  const send=channel.send
  const services=platform()
  let staged,bridge,reader
  const grant=structuredClone(policy)
  const drop=services.provide('prepareStudy',1,ctx=>async ()=>{
    const view=await snapshot(send,{limit:3})
    const data=await studyView(send,async()=>view)(ctx)()
    return {data,through:view.through}
  })
  const app=services.mount('lesson',{prepareStudy:1},{prepareStudy:grant.aliases??{}})
  if(grant.targets){
    bridge=bindFeedback(send,{owner:grant.owner,targets:grant.targets,version,snapshot,
      onClose:()=>store.revoke(ticket)})
    services.provide('marks',1,({onClose})=>{onClose(bridge.close);return bridge.marks})
    reader=services.mount('reader',{marks:1},{marks:true})
  }
  const check=({recipient,purpose})=>{
    if(!recipient||!purpose||recipient!==grant.recipient||purpose!==grant.purpose)throw Error('DENIED')
  }
  async function prepare(request){
    check(request)
    const {data,through}=await app.api.prepareStudy()
    const token=randomUUID()
    staged={data,token,through}
    return token
  }
  function release(request){
    check(request)
    if(!staged||staged.token!==request.token)throw Error('RESET')
    const {data,through}=staged
    staged=undefined
    const r=send({v:version,op:'read',args:{after:0,through:null,limit:1}})
    if(!r.ok)throw Error(r.error)
    // Conservative: any intervening commit invalidates this prepared context.
    if(r.result.through!==through)throw Error('REFRESH')
    return data
  }
  return {
    send,snapshot:options=>snapshot(send,options),prepare,release,
    pending:channel.pending,reserve:({id,turn})=>channel.reserve(id,turn),
    attached:({id,turn})=>channel.attached(id,turn),
    ...(reader?{marks:reader.api.marks,gesture:bridge.gesture}:{}),
    stop(){staged=undefined;drop();if(reader)reader.close();else store.revoke(ticket)}
  }
}
