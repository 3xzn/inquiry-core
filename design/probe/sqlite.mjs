// Disposable standalone stores only. Never create tables in an existing learning library.
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {openCore,version} from './v04.mjs'

function unpack(row){
  if(!row)return
  const {protocol:v,space,...event}=row
  return {...event,v,args:JSON.parse(event.args)}
}
function storageFor(db,space,multi){
  const stmt=sql=>db.prepare(sql)
  const select=multi?'SELECT * FROM ic_log JOIN ic_writer USING(space,id)':'SELECT * FROM ic_log'
  const lookup=stmt(select+' WHERE space=? AND id=?')
  const last=stmt('SELECT last_seq n FROM ic_space WHERE space=?')
  const page=stmt(select+' WHERE space=? AND seq>? AND seq<=? ORDER BY seq')
  const insert=stmt('INSERT INTO ic_log VALUES(?,?,?,?,?,?,?,?,?,?)')
  const link=stmt('INSERT INTO ic_link VALUES(?,?,?,?,?)')
  const update=stmt('UPDATE ic_space SET last_seq=? WHERE space=?')
  const events={
    get length(){return last.get(space).n},
    lookup:id=>unpack(lookup.get(space,id)),
    slice:(after,end)=>page.all(space,after,end).map(unpack),
    push(e){
      insert.run(space,e.v,e.seq,e.id,e.at,e.actor,e.role,e.via,e.op,JSON.stringify(e.args))
      if(multi)db.prepare('INSERT INTO ic_writer VALUES(?,?,?)').run(space,e.id,e.writer)
      const a=e.args
      const links=e.op==='say'?a.links:
        (e.op==='judge'?['target','aspect','prev']:e.op==='amend'?['original','prev','replacement']:[])
          .filter(as=>a[as]).map(as=>({as,id:a[as]}))
      links.forEach(({as,id},i)=>link.run(space,e.id,i,as,id))
      update.run(e.seq,space)
    }
  }
  const idx=stmt('SELECT event FROM ic_index WHERE space=? AND family=? AND tuple=?')
  const save=stmt('INSERT INTO ic_index VALUES(?,?,?,?) ON CONFLICT(space,family,tuple) DO UPDATE SET event=excluded.event')
  const index=family=>({
    get:key=>events.lookup(idx.get(space,family,key)?.event??''),
    has:key=>!!idx.get(space,family,key),
    set:(key,value)=>save.run(space,family,key,value.id)
  })
  const receipt=stmt('SELECT body,event FROM ic_receipt WHERE space=? AND actor=? AND role=? AND via=? AND request=?')
  const ack=stmt('INSERT INTO ic_receipt VALUES(?,?,?,?,?,?,?)')
  const seen={
    get(key){
      const row=receipt.get(space,...JSON.parse(key))
      return row&&{body:row.body,result:events.lookup(row.event)}
    },
    set:(key,{body,result})=>ack.run(space,...JSON.parse(key),body,result.id)
  }
  return {events,origins:index('origin'),pins:index('pin'),heads:index('judgment'),edits:index('edit'),seen}
}

export const openStore=(path,identity)=>openBackend(path,identity,{version,openCore})
export function openBackend(path,{owner,space},{version,openCore,extension}){
  const db=new DatabaseSync(path)
  let closed=false
  function tx(run,write=true){
    db.exec(write?'BEGIN IMMEDIATE':'BEGIN')
    try{
      const result=run()
      db.exec(result?.ok===false?'ROLLBACK':'COMMIT')
      return result
    }catch(e){
      if(db.isTransaction)db.exec('ROLLBACK')
      throw e
    }
  }
  try{
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=100')
    const authorize=openCore({owner,space,storage:s=>storageFor(db,s,!!extension)})
    tx(()=>{
      if(!db.prepare('SELECT 1 FROM sqlite_master LIMIT 1').get()){
        db.exec(readFileSync(new URL('./layout.sql',import.meta.url),'utf8'))
        db.exec('CREATE TABLE ic_fixture(space TEXT PRIMARY KEY,owner TEXT NOT NULL,protocol TEXT NOT NULL) STRICT')
        if(extension)db.exec(extension.schema)
        db.prepare('INSERT INTO ic_fixture VALUES(?,?,?)').run(space,owner,version)
        db.prepare('INSERT INTO ic_space(space) VALUES(?)').run(space)
      }
      if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ic_fixture'").get())throw Error('FOREIGN_STORE')
      const meta=db.prepare('SELECT * FROM ic_fixture').get()
      if(meta?.owner!==owner||meta.space!==space||meta.protocol!==version)throw Error('MISMATCH')
    })
    const queue=db.prepare("INSERT INTO ic_delivery VALUES(?,?,?,NULL,'pending')")
    function bind(grant){
      const {destination}=grant
      if(destination!==undefined&&(!destination||typeof destination!=='string'||grant.role!=='owner'))throw Error('DENIED')
      const port=authorize(grant)
      return input=>{
        const error=code=>({v:version,ok:false,error:code})
        if(closed)return error('RESET')
        try{
          const cmd=structuredClone(input)
          const write=!['read','head'].includes(cmd?.op)
          return tx(()=>{
            if(extension&&!grant.active())return error('RESET')
            const before=((destination||extension)&&cmd?.op==='judge'||extension&&cmd?.op==='amend')?
              db.prepare('SELECT last_seq AS n FROM ic_space WHERE space=?').get(space).n:null
            const r=port(cmd)
            if(r.ok&&before!==null&&r.result.seq>before){
              if(extension&&cmd.op==='amend'){
                db.prepare(`UPDATE ic_delivery SET state='cancelled' WHERE space=? AND state IN ('pending','reserved')
                  AND event IN (SELECT source FROM ic_link WHERE space=? AND target=? AND kind IN ('target','aspect'))`)
                  .run(space,space,cmd.args.original)
              }
              if(extension&&cmd.op==='judge'&&cmd.args.prev)db.prepare("UPDATE ic_delivery SET state='cancelled' WHERE space=? AND event=? AND state IN ('pending','reserved')")
                .run(space,cmd.args.prev)
              if(destination&&cmd.op==='judge')queue.run(space,destination,r.result.id)
            }
            return r
          },write)
        }catch(e){return error(e.errcode===5?'BUSY':e.name==='DataCloneError'?'INVALID':'STORAGE')}
      }
    }
    // Delivery belongs to the host. A reservation survives restart and must be reconciled.
    function pending(destination){
      const who=extension?',(SELECT w.writer FROM ic_writer w WHERE w.space=l.space AND w.id=l.id) AS writer':''
      return db.prepare(`SELECT l.*,d.state,d.turn${who} FROM ic_delivery d JOIN ic_log l
        ON d.space=l.space AND d.event=l.id WHERE d.space=? AND d.destination=?
        AND d.state IN ('pending','reserved') ORDER BY l.seq`).all(space,destination).map(unpack)
    }
    function reserve(destination,event,turn){
      if(typeof turn!=='string'||!turn)throw Error('INVALID')
      return db.prepare("UPDATE ic_delivery SET state='reserved',turn=? WHERE space=? AND destination=? AND event=? AND state='pending'")
        .run(turn,space,destination,event).changes===1
    }
    function attached(destination,event,turn){
      return db.prepare("UPDATE ic_delivery SET state='attached' WHERE space=? AND destination=? AND event=? AND state='reserved' AND turn=?")
        .run(space,destination,event,turn).changes===1
    }
    function cancel(destination){
      return db.prepare("UPDATE ic_delivery SET state='cancelled' WHERE space=? AND destination=? AND state IN ('pending','reserved')")
        .run(space,destination).changes
    }
    const root={bind,pending,reserve,attached,cancel,close(){if(!closed){closed=true;db.close()}}}
    return extension?extension.wrap({root,db,tx,owner,space,authorize,closed:()=>closed}):root
  }catch(e){db.close();throw e}
}
