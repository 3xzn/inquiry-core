import assert from 'node:assert/strict'
import { openCore, version, snapshot } from 'inquiry-core'

export const link = (as, id) => ({as, id})
export const refs = object => Object.entries(object).flatMap(([as, ids]) =>
  [ids].flat().map(id => link(as, id)))
export const row = (view, id) => view.statements.find(x => x.id === id)
export const event = (view, id) => view.items.find(x => x.id === id)
export const command = (op,args,key) => ({v:version, op, args, ...(key===undefined?{}:{key})})
export function ok(reply) {
  assert.equal(reply.ok,true,reply.error)
  assert.equal(reply.v,'0.6')
  return reply.result
}
export async function scene(t, options={}) {
  let sequence=0
  if(process.env.IC_TEST_SQLITE==='1' && !options.store){
    const {openStore}=await import('inquiry-core/core/sqlite')
    const {mkdtempSync,rmSync}=await import('node:fs')
    const {join}=await import('node:path')
    const {tmpdir}=await import('node:os')
    const root=mkdtempSync(join(tmpdir(),'ic-scene-'))
    t.after(()=>options.store.close())
    t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:3}))
    options.store=openStore({path:join(root,'study.db'),mode:'create'})
  }
  const api=await openCore({space:'study',owner:'me',...options})
  t.after(()=>api.close())
  async function bind(via,role='owner',actor=role==='owner'?'me':role,options={}) {
    const allowed={
      owner:['read','head','say','amend','judge'], agent:['read','say','amend'],
      reader:['read'], provider:['pin','read']
    }[role]
    const grant={via,writer:via,actor,role,allowed,...options}
    const ticket=await api.issue(grant)
    const port=await api.connect(ticket)
    const send=(op,args,key)=>port(command(op,args,key))
    const write=async(op,args,key='op.'+(++sequence))=>ok(await send(op,args,key)).id
    return {ticket,grant,port,send,write,
      view:options=>snapshot(port,options),
      say:(kind,text,links={})=>write('say',{kind,text,links:refs(links)}),
      withdraw:(original,prev=null)=>write('amend',{original,prev,change:'withdraw',replacement:null}),
      judge:(target,axis,value,prev=null,aspect=null)=>write('judge',{target,aspect,axis,value,prev})
    }
  }
  return {api,bind,me:await bind('desk'),phone:await bind('mobile'),
    tutor:await bind('desk','agent'),source:await bind('book','provider')}
}
