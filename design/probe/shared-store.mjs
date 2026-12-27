// Trusted local host only. The application never receives the database or admin handle.
import {randomUUID} from 'node:crypto'
import {openBackend} from './sqlite.mjs'
import {version,openCore} from './v05.mjs'

const schema=`
CREATE TABLE ic_writer(
  space TEXT NOT NULL, id TEXT NOT NULL, writer TEXT NOT NULL,
  PRIMARY KEY(space,id), FOREIGN KEY(space,id) REFERENCES ic_log(space,id) ON DELETE CASCADE
) STRICT;
CREATE TABLE ic_access(
  slot TEXT PRIMARY KEY, ticket TEXT UNIQUE NOT NULL, spec TEXT NOT NULL
) STRICT;`
const deny=code=>{throw Error(code)}
const ops=new Set(['pin','say','judge','head','read','amend'])

function wrap({root,db,tx,space,authorize,closed}){
  const lookup=db.prepare('SELECT spec FROM ic_access WHERE ticket=?')
  const present=t=>!closed()&&!!lookup.get(t)
  function revoke(t){
    if(!present(t))return false
    root.cancel(JSON.parse(lookup.get(t).spec).route)
    return db.prepare('DELETE FROM ic_access WHERE ticket=?').run(t).changes===1
  }
  function issue(input){
    const {writer,actor,role,via,allowed,originAuthority,destination,binding="main"}=structuredClone(input)
    if(typeof binding!=='string'||!binding||binding.length>256)deny('INVALID')
    if(!Array.isArray(allowed)||!allowed.every(op=>ops.has(op)))deny('INVALID')
    if(destination!==undefined&&(role!=='owner'||!allowed.includes('judge')||!allowed.includes('read')||typeof destination!=='string'||!destination))deny('INVALID')
    if(originAuthority!==undefined&&(role!=='owner'||!allowed.includes('say')))deny('DENIED')
    const spec={space,writer,actor,role,via,allowed,originAuthority,destination,binding,route:randomUUID()}
    authorize(spec)
    const slot=JSON.stringify([writer,actor,role,via,binding])
    const ticket=randomUUID()
    return tx(()=>{
      const prev=db.prepare('SELECT ticket FROM ic_access WHERE slot=?').get(slot)
      if(prev)revoke(prev.ticket)
      db.prepare('INSERT INTO ic_access VALUES(?,?,?)').run(slot,ticket,JSON.stringify(spec))
      return ticket
    })
  }
  function connect(ticket){
    const row=!closed()&&lookup.get(ticket)
    if(!row)deny('RESET')
    const spec=JSON.parse(row.spec)
    const active=()=>present(ticket)
    const send=root.bind({...spec,active,destination:spec.destination?spec.route:undefined})
    function delivery(action,write=true){
      if(closed())deny('RESET')
      return tx(()=>{
        if(!active())deny('RESET')
        if(!spec.destination||!spec.allowed.includes('read'))deny('DENIED')
        return action()
      },write)
    }
    return {send,
      pending:()=>delivery(()=>root.pending(spec.route),false),
      reserve:(id,turn)=>delivery(()=>root.reserve(spec.route,id,turn)),
      attached:(id,turn)=>delivery(()=>root.attached(spec.route,id,turn))}
  }
  return {issue,connect,revoke:t=>tx(()=>revoke(t)),close:root.close}
}
export const openStore=(path,identity)=>openBackend(path,identity,{version,openCore,extension:{schema,wrap}})
