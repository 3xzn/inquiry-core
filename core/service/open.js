import {randomUUID} from 'node:crypto'
import {Fault, requireThat as check, isKey, text, version, rights, tuple, validate, writes, copyJSON,position} from '../domain/schema.js'
import {decide,query} from '../domain/commands.js'
import {planBatch} from '../domain/batch.js'
import {chunks} from './chunks.js'
import {memoryStore} from './memory.js'
import {selectCurrent} from '../domain/select.js'
import {referrers,walk as traverse} from '../domain/references.js'
import {history} from '../domain/history.js'
import {trackedReader} from '../domain/track.js'

function grantFor(space,owner,input) {
  const {actor,role,via,writer,binding='main',originAuthority,allowed=[]} = input
  check(input.space === undefined || input.space === space,'DENIED')
  check([actor,via,writer].every(isKey) && text(binding,256) && Array.isArray(allowed))
  check(rights.has(role) && (role !== 'owner' || actor === owner),'DENIED')
  const permissions=copyJSON(allowed)
  check(permissions.every(op=>rights.get(role).includes(op)),'DENIED')
  if (originAuthority !== undefined) check(isKey(originAuthority) && role === 'owner','DENIED')
  const group=tuple(space,actor,role,via,writer,binding)
  return {space,actor,role,via,writer,binding,originAuthority,allowed:permissions,group,ticket:randomUUID()}
}

export function openCore({space,owner,store=memoryStore(),clock=Date.now,newId=randomUUID}) {
  check(isKey(space) && isKey(owner))
  store.bind?.({space,owner})
  const metadata=()=>({at:clock(),id:newId()})
  function active(tx,ticket) {
    const g=tx.get('tickets',ticket)
    check(g && g.space === space,'RESET')
    return g
  }
  async function issue(input) {
    const grant=grantFor(space,owner,input)
    return store.writeTx(tx=>({grant,remove:tx.get('bindings',grant.group),result:grant.ticket}))
  }
  async function connect(ticket) {
    await store.readTx(tx=>{active(tx,ticket);return {result:true}})
    return async input=>{
      try {
        // Read only a data descriptor to route the transaction. Validation follows authorization.
        const op=input && Object.getOwnPropertyDescriptor(input,'op')?.value
        const write=writes.includes(op)
        const operation=tx=>{
          const g=active(tx,ticket)
          const request=validate(input,g)
          check(request.cmd.op===op)
          return write ? {...decide(tx,g,request,metadata),ticket} : {result:query(tx,g,request.cmd)}
        }
        const result=await (write ? store.writeTx(operation) : store.readTx(operation))
        return {v:version,ok:true,result}
      } catch (error) {
        return {v:version,ok:false,error:error instanceof Fault ? error.code : 'STORAGE'}
      }
    }
  }
  async function read(ticket,fn){
    return store.readTx(tx=>{
      const grant=active(tx,ticket)
      check(grant.allowed.includes('read'),'DENIED')
      return {result:fn(tx)}
    })
  }
  const select=(ticket,ids)=>read(ticket,tx=>selectCurrent(tx,ids))
  // Immutable pins cannot be corrected or depend on other events. Only here
  // can both current judgments be read without walking the dependency graph.
  async function pinHeads(ticket,input){
    return read(ticket,tx=>{
      const grant=active(tx,ticket)
      check(grant.allowed.includes('head'),'DENIED')
      const ids=copyJSON(input)
      check(Array.isArray(ids)&&ids.length<=32&&ids.every(isKey))
      const rows=ids.map(target=>{
        check(tx.get('events',target)?.op==='pin','REVIEW')
        const row={}
        for(const axis of ['understand','endorse']){
          const key=position(grant.actor,{target,axis,aspect:null})
          const e=tx.get('heads',key)
          row[axis]=e?{id:e.id,value:e.args.value}:null
        }
        return row
      })
      return {through:tx.last,rows}
    })
  }
  const references=(ticket,id,page)=>read(ticket,tx=>referrers(tx,id,page))
  const track=(ticket,ids)=>trackedReader(read,ticket,ids)
  async function batch(ticket,commands){
    check(typeof store.batchTx==='function','VERSION')
    return store.batchTx(tx=>planBatch(tx,active(tx,ticket),commands,metadata))
  }
  const batches=(ticket,source,options)=>chunks(batch,ticket,source,options)
  const find=(ticket,filter,page)=>read(ticket,tx=>history(tx,filter,page))
  const walk=(ticket,id,options)=>read(ticket,tx=>traverse(tx,id,options))
  return {issue,connect,select,pinHeads,references,track,find,walk,batch,batches,revoke:async ticket=>store.writeTx(()=>({remove:ticket,result:true})),
    close:async()=>store.close()}
}
