import {DatabaseSync} from 'node:sqlite'
import {openSync,closeSync,realpathSync} from 'node:fs'
import {isAbsolute} from 'node:path'
import {randomUUID} from 'node:crypto'
import {Fault,requireThat as check,tuple,version} from '../domain/schema.js'

import {indexKey} from '../domain/commands.js'
import {affectsProjection,install,installLookupIndexes} from './layout.js'
import {filteredPage,installHistoryIndexes} from './history.js'
import {refs} from '../domain/references.js'

export function connectStorage({path,mode,timeout=2000,projection},bridge) {
  if(projection) check(typeof projection.id==='string' && projection.id.length>0 &&
    typeof projection.apply==='function' && projection.apply.constructor.name==='Function')
  check(isAbsolute(path) && ['create','existing'].includes(mode))
  check(Number.isInteger(timeout) && timeout>=0 && timeout<=60000)
  if (mode==='create') closeSync(openSync(path,'wx'))
  const db=new DatabaseSync(realpathSync(path))
  // Older builds do not know about ic_local. Fail their writes at the database
  // boundary too, even if they already had an open connection before registration.
  if(projection)db.function('ic_projection_id',()=>projection.id)
  let bound,closed=false
  const cache=new Map()
  function stmt(sql) {
    if (!cache.has(sql)) cache.set(sql,db.prepare(sql))
    return cache.get(sql)
  }
  const get=(sql,...args)=>stmt(sql).get(...args)
  const run=(sql,...args)=>stmt(sql).run(...args)
  function identity(){
    const layout=get('PRAGMA user_version').user_version
    check(layout===(bridge?7:1) && get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ic_space'"),'VERSION')
    const meta=get('SELECT * FROM ic_space WHERE singleton=1')
    check(meta?.layout===layout && meta.protocol===version,'VERSION')
    return meta
  }
  function transaction(write,fn,initial=false) {
    check(!closed,'RESET')
    check(!db.isTransaction,'BUSY')
    try {
      db.exec(write?'BEGIN IMMEDIATE':'BEGIN')
      const meta=identity()
      if (!initial) check(bound && meta.epoch===bound.epoch && meta.space===bound.space && meta.owner===bound.owner,'RESET')
      const registered=get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ic_local'")
      if(registered) check(projection && get("SELECT value FROM ic_local WHERE k=''")?.value===projection.id,'VERSION')
      else if(projection){
        check(initial && (meta.space===null || bridge && !get('SELECT 1 FROM ic_log LIMIT 1')),'VERSION')
        db.exec('CREATE TABLE ic_local(k TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT')
        run('INSERT INTO ic_local VALUES(?,?)','',projection.id)
        for(const table of ['ic_log','ic_access','ic_space']){
          for(const op of ['INSERT','UPDATE','DELETE']){
            db.exec(`CREATE TRIGGER guard_${table}_${op} BEFORE ${op} ON ${table}
              WHEN ic_projection_id() IS NOT (SELECT value FROM ic_local WHERE k='')
              BEGIN SELECT RAISE(ABORT,'projection mismatch'); END`)
          }
        }
      }
      const result=fn(meta)
      check(!result?.then)
      db.exec('COMMIT')
      return result
    } catch(error) {
      if(db.isTransaction) db.exec('ROLLBACK')
      if(error instanceof Fault) throw error
      throw new Fault([5,6].includes(error.errcode & 255)?'BUSY':'STORAGE')
    }
  }
  try {
    bridge?.configure?.(db)
    db.exec('PRAGMA busy_timeout='+timeout+'; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON')
    if(mode==='create'){
      db.exec('BEGIN IMMEDIATE')
      install(db,1)
      db.exec('PRAGMA user_version=1; COMMIT')
    }
    identity()
  } catch(e) {db.close(); throw e}
  const parse=r=>r && JSON.parse(r.body)
  const tx={
    canClear:a=>bridge?.canClear(db,a)===true,
    get last(){return get('SELECT coalesce(max(seq),0) AS n FROM ic_log').n},
    page(after,through,count) {
      return stmt('SELECT body FROM ic_log WHERE seq>? AND seq<=? ORDER BY seq LIMIT ?').all(after,through,count).map(parse)
    },
    history:(...args)=>filteredPage(db,...args),
    changes(after,count){
      return stmt(`SELECT body FROM ic_log WHERE seq>? AND ${affectsProjection}
        ORDER BY seq LIMIT ?`).all(after,count).map(parse)
    },
    referrers(ref,after,through,count){
      return stmt(`SELECT DISTINCT r.id FROM ic_link r CROSS JOIN ic_log l ON l.id=r.id
        WHERE r.ref=? AND r.id>? AND l.seq<=? ORDER BY r.id LIMIT ?`)
        .all(ref,after,through,count).map(row=>row.id)
    },
    *precedences(left,right){
      // Older layouts have just the reference index. Never upgrade on open.
      const indexed=get("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='ic_order_pair'")
      const rows=indexed
        ? stmt('SELECT l.body FROM ic_index i JOIN ic_log l USING(id) WHERE i.kind=?')
          .iterate('pair:'+tuple(left,right))
        : stmt(`SELECT l.body FROM ic_link r CROSS JOIN ic_log l ON l.id=r.id
          WHERE r.ref=? AND EXISTS(SELECT 1 FROM ic_link p WHERE p.ref=? AND p.id=r.id)
          AND json_extract(l.body,'$.args.kind')='precedes'`).iterate(left,right)
      for(const row of rows)yield parse(row)
    },
    get(map,k){
      if(k==null) return
      if(map==='tickets') return parse(get('SELECT body FROM ic_access WHERE ticket=?',k))
      if(map==='bindings') return get('SELECT ticket FROM ic_access WHERE binding=?',k)?.ticket
      if(map==='events') return parse(get('SELECT body FROM ic_log WHERE id=?',k))
      if(map==='receipts'){
        const r=get('SELECT body,id FROM ic_receipt WHERE k=?',k)
        return r && {body:r.body,result:this.get('events',r.id)}
      }
      return parse(get('SELECT l.body FROM ic_index i JOIN ic_log l USING(id) WHERE kind=? AND k=?',map,k))
    }
  }
  function index(e){
    const pair=indexKey(e)
    if(pair) run('INSERT OR REPLACE INTO ic_index VALUES(?,?,?)',...pair,e.id)
    refs(e).forEach((ref,i)=>run('INSERT INTO ic_link VALUES(?,?,?)',e.id,i,ref))
  }
  // Only trusted installation code can register a synchronous derived index.
  // Expire the capability on return, including when a callback throws.
  function local(fn){
    let active=true
    const verify=k=>check(active && typeof k==='string' && k.length>0,'DENIED')
    const kv={
      get(k){verify(k);return parse(get('SELECT value AS body FROM ic_local WHERE k=?',k))},
      set(k,v){verify(k);run('INSERT OR REPLACE INTO ic_local VALUES(?,?)',k,JSON.stringify(v))},
      delete(k){verify(k);run('DELETE FROM ic_local WHERE k=?',k)},
      entries(prefix){
        verify(prefix)
        // For ASCII namespaces use the primary key range, including arbitrary
        // Unicode suffixes. Keep the general predicate for other callers.
        if(/^[\x20-\x7e]+$/.test(prefix)){
          const end=prefix.slice(0,-1)+String.fromCharCode(prefix.charCodeAt(prefix.length-1)+1)
          return stmt('SELECT k,value FROM ic_local WHERE k>=? AND k<?').all(prefix,end).map(r=>[r.k,JSON.parse(r.value)])
        }
        return stmt('SELECT k,value FROM ic_local WHERE instr(k,?)=1').all(prefix).map(r=>[r.k,JSON.parse(r.value)])
      }
    }
    try{return structuredClone(fn(kv))}finally{active=false}
  }
  function apply({grant,remove,append,receipt,result,ticket}) {
    const prior=bridge?.durable&&grant&&remove?tx.get('tickets',remove):null
    const rebind=!!(prior && prior.group===grant.group && prior.role==='owner' &&
      JSON.stringify(prior.allowed)===JSON.stringify(grant.allowed) && prior.originAuthority===grant.originAuthority)
    if(remove) run('DELETE FROM ic_access WHERE ticket=?',remove)
    if(grant) run('INSERT INTO ic_access VALUES(?,?,?)',grant.ticket,grant.group,JSON.stringify(grant))
    if(append){
      run('INSERT INTO ic_log VALUES(?,?,?,?,?)',append.seq,append.id,bound.space,version,JSON.stringify(append))
      index(append)
      bridge?.write(db,append)
    }
    if(projection && (append || remove || grant)) {
      local(kv=>projection.apply(kv,structuredClone({append,ticket,remove,issued:grant?.ticket,rebind})))
    }
    if(receipt) run('INSERT INTO ic_receipt VALUES(?,?,?)',receipt[0],receipt[1].body,result.id)
    return result
  }
  function rebuild(){
    db.exec('DELETE FROM ic_link;DELETE FROM ic_index')
    for(const r of stmt('SELECT body FROM ic_log ORDER BY seq').iterate())index(parse(r))
  }
  return {
    bind({space,owner}){
      check(!bound,'DENIED')
      bound=transaction(true,meta=>{
        if(meta.space===null) run('UPDATE ic_space SET space=?,owner=?',space,owner)
        else check(meta.space===space && meta.owner===owner,'DENIED')
        return {space,owner,epoch:meta.epoch}
      },true)
    },
    local:(ticket,through,fn)=>transaction(true,()=>{
      check(projection,'DENIED')
      const g=tx.get('tickets',ticket)
      check(g,'RESET')
      check(g.allowed.includes('read'),'DENIED')
      check(through===null || tx.last===through,'STALE')
      return local(kv=>fn(kv,tx.last))
    }),
    readTx:fn=>transaction(false,()=>fn(tx).result),
    writeTx:fn=>transaction(true,()=>apply(fn(tx))),
    batchTx:fn=>transaction(true,()=>{
      const {batch,result}=fn(tx)
      batch.forEach(apply)
      return result
    }),
    rebuild:()=>transaction(true,rebuild),
    prepareIndexes:()=>transaction(true,()=>{
      const previous=get("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='ic_order_pair'")
      if(!previous){
        db.exec('DROP INDEX IF EXISTS ic_reverse')
        installLookupIndexes(db)
        rebuild()
      }
      installHistoryIndexes(db)
    }),
    // Administrative operation for an unreferenced statement only. Rotation
    // invalidates cursors even when the last remaining sequence number changes.
    forget:id=>transaction(true,()=>{
      const e=tx.get('events',id)
      check(e,'NOT_FOUND')
      check(e.op==='say' && !get('SELECT 1 FROM ic_link WHERE ref=?',id),'REVIEW')
      if(projection) run("DELETE FROM ic_local WHERE k<>''")
      bridge?.erased(db)
      run('DELETE FROM ic_receipt WHERE id=?',id)
      run('DELETE FROM ic_link WHERE id=?',id)
      run('DELETE FROM ic_index WHERE id=?',id)
      run('DELETE FROM ic_log WHERE id=?',id)
      db.exec('DELETE FROM ic_access')
      run('UPDATE ic_space SET epoch=?',randomUUID())
    }),
    reset:()=>transaction(true,meta=>{
      if(projection) run("DELETE FROM ic_local WHERE k<>''")
      if (meta.layout===7) bridge.clear(db,!!projection)
      db.exec('DELETE FROM ic_access;DELETE FROM ic_receipt;DELETE FROM ic_index;DELETE FROM ic_link;DELETE FROM ic_log')
      run('UPDATE ic_space SET epoch=?',randomUUID())
    }),
    close(){ if(!closed){db.close();closed=true} }
  }
}
