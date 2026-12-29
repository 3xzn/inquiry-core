// Production adapter. Only the trusted installer owns this module's handles.
import {DatabaseSync,backup} from 'node:sqlite'
import {randomUUID,createHash} from 'node:crypto'
import {openSync,closeSync,readSync,existsSync,mkdirSync,linkSync,unlinkSync,lstatSync} from 'node:fs'
import {dirname,isAbsolute,join} from 'node:path'
import {install} from '../sqlite/layout.js'
import {connectStorage} from '../sqlite/store.js'
import {requireThat as check} from '../domain/schema.js'
import {legacyBridge,mapLegacy,tables} from './legacy.js'

const version=db=>db.prepare('PRAGMA user_version').get().user_version
const extra=['ic_live','ic_revision']
const records=new Set(['events','understandings','grounds','portrait','materials','methods'])
function verify(db){
  check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok' &&
    !db.prepare('PRAGMA foreign_key_check').get(),'STORAGE')
}
function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE')
  try{
    const result=fn()
    db.exec('COMMIT')
    return result
  }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
}
function identity(db){
  check(version(db)===7 && db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ic_live'").get(),'VERSION')
  const meta=db.prepare('SELECT * FROM ic_space WHERE singleton=1').get()
  check(meta?.layout===7&&meta.protocol==='0.6'&&meta.owner==='local'&&meta.space,'VERSION')
  return meta
}
function create(db,backupHash=null){
  check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name GLOB 'ic_*'").get(),'VERSION')
  install(db,7,randomUUID(),'local')
  db.exec(`CREATE TABLE ic_live(singleton INTEGER PRIMARY KEY CHECK(singleton=1),dirty INTEGER NOT NULL,backup_hash TEXT) STRICT;
    CREATE TABLE ic_revision(seq INTEGER PRIMARY KEY,source TEXT NOT NULL,object TEXT NOT NULL,
      op TEXT NOT NULL,body TEXT) STRICT;
    CREATE INDEX ic_revision_object ON ic_revision(source,object,seq);
    CREATE INDEX ic_message_lookup ON events(message_id,session_id,kind)`)
  db.prepare('INSERT INTO ic_live VALUES(1,0,?)').run(backupHash)
  const report=mapLegacy(db)
  for(const table of tables){
    const columns=db.prepare('PRAGMA table_info('+table+')').all().map(c=>c.name)
    check(columns.length && columns.every(c=>/^[A-Za-z_][A-Za-z_0-9]*$/.test(c)),'VERSION')
    const json=prefix=>'json_object('+columns.map(c=>"'"+c+"',"+prefix+'"'+c+'"').join(',')+')'
    const tracked=records.has(table)
    if(tracked)db.exec(`INSERT INTO ic_revision(source,object,op,body)
      SELECT '${table}',id,'baseline',${json('')} FROM ${table}`)
    for(const op of ['INSERT','UPDATE','DELETE']){
      const ref=op==='DELETE'?'OLD':'NEW'
      const object=tracked?ref+'.id':'CAST('+ref+'.rowid AS TEXT)'
      // Keep the old teaching tables as the materialized graph. The journal
      // is part of the same SQLite transaction, including batch rollback.
      db.exec(`CREATE TRIGGER ic_guard_${table}_${op} AFTER ${op} ON ${table} BEGIN
        SELECT CASE WHEN ic_authorized() IS NOT 1 THEN RAISE(ABORT,'DENIED') END;
        UPDATE ic_live SET dirty=1 WHERE dirty=0;
        ${tracked&&op==='DELETE'?"DELETE FROM ic_revision WHERE source='"+table+"' AND object=OLD.id;":''}
        INSERT INTO ic_revision(source,object,op,body) VALUES('${table}',${object},'${op}',
          ${tracked&&op!=='DELETE'?json('NEW.'):'NULL'});
      END`)
    }
  }
  for(const table of ['ic_log','ic_access'])for(const op of ['INSERT','DELETE','UPDATE']){
    db.exec(`CREATE TRIGGER ic_dirty_${table}_${op} AFTER ${op} ON ${table}
      BEGIN UPDATE ic_live SET dirty=1 WHERE dirty=0; END`)
  }
  db.exec('PRAGMA user_version=7')
  identity(db)
  verify(db)
  return report
}

export function openLive({path,schema}){
  check(isAbsolute(path)&&typeof schema==='string')
  mkdirSync(dirname(path),{recursive:true})
  if(existsSync(path)){
    check(lstatSync(path).isFile(),'DENIED')
    const input=new DatabaseSync(path,{readOnly:true})
    try{check(version(input)!==6,'MIGRATION_REQUIRED')}finally{input.close()}
  }
  const db=new DatabaseSync(path)
  let meta,closed=false
  try{
    db.exec('PRAGMA busy_timeout=5000')
    transaction(db,()=>{
      const n=version(db)
      check(n!==6,'MIGRATION_REQUIRED')
      if(!n){
        check(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table'").get(),'VERSION')
        db.exec(schema)
        create(db)
      }
      meta=identity(db)
      check(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='trigger' AND name GLOB 'ic_guard_*'").get().n===tables.length*3,'VERSION')
    })
    db.exec('PRAGMA journal_mode=WAL')
  }catch(e){db.close();throw e}
  const {space,owner,epoch}=meta
  function validate(conn){
    check(!closed,'RESET')
    const current=identity(conn)
    check(current.epoch===epoch && current.space===space,'RESET')
    return true
  }
  function configure(conn){
    validate(conn)
    conn.function('ic_authorized',()=>closed?0:1)
  }
  function openStore({projection}={}){
    validate(db)
    return connectStorage({path,mode:'existing',projection},{
      configure,durable:true,write:legacyBridge.write,canClear:legacyBridge.canClear,
      erased:conn=>conn.exec('UPDATE ic_live SET dirty=1'),
      clear(conn,projected){
        legacyBridge.clear(conn,projected,extra)
        conn.exec('DELETE FROM ic_revision; UPDATE ic_live SET dirty=1')
      }
    })
  }
  function catalog(session,message,{pinnedOnly=false}={}){
    check(typeof session==='string'&&session.trim()&&(message===undefined||typeof message==='string'&&message.trim()))
    check(!closed,'RESET')
    return transaction(db,()=>{validate(db);return mapLegacy(db,session,message,pinnedOnly)})
  }
  function close(){if(!closed){closed=true;db.close()}}
  return Object.freeze({path,space,owner,openStore,close,
    teaching:()=>Object.freeze({path,validate,configure,catalog,close,live:true})})
}

function digest(path){
  const h=createHash('sha256'),buf=Buffer.alloc(131072),fd=openSync(path,'r')
  try{let n;while((n=readSync(fd,buf)))h.update(buf.subarray(0,n));return h.digest('hex')}
  finally{closeSync(fd)}
}
async function copy(source,path,n){
  const input=new DatabaseSync(source,{readOnly:true})
  try{
    check(version(input)===n,'VERSION')
    verify(input)
    closeSync(openSync(path,'wx',0o600))
    await backup(input,path)
  }finally{input.close()}
  // Make the snapshot self-contained before hashing or moving it.
  const snapshot=new DatabaseSync(path)
  try{check(snapshot.prepare('PRAGMA journal_mode=DELETE').get().journal_mode==='delete','BUSY')}
  finally{snapshot.close()}
  const out=new DatabaseSync(path,{readOnly:true})
  try{verify(out);check(version(out)===n,'VERSION')}finally{out.close()}
}
// Offline only. Never rename or overwrite a user library. The old home
// remains usable until the operator selects the new directory.
export async function migrateLive({source,directory,review}){
  check(isAbsolute(source)&&isAbsolute(directory))
  mkdirSync(directory,{recursive:true})
  const path=join(directory,'learn.db'),base=join(directory,'backup-v6.db')
  check(!existsSync(path)&&!existsSync(path+'-wal')&&!existsSync(path+'-shm'),'EXISTS')
  const pending=join(directory,'pending-'+randomUUID()+'.db')
  if(!existsSync(base))await copy(source,base,6)
  else check(false,'EXISTS')
  const hash=digest(base)
  await copy(base,pending,6)
  const db=new DatabaseSync(pending)
  let report
  try{
    db.exec('PRAGMA journal_mode=DELETE')
    report=transaction(db,()=>{
      const mapped=create(db,hash)
      if(review)check(review(structuredClone(mapped))===true,'REVIEW')
      return mapped
    })
  }finally{db.close()}
  check(hash===digest(base),'REVIEW')
  linkSync(pending,path)
  unlinkSync(pending)
  return {path,base,hash,report}
}

export async function recoverLive({path,base,hash,directory}){
  check([path,base,directory].every(isAbsolute))
  mkdirSync(directory,{recursive:true})
  const preserved=join(directory,'preserved-v7.db')
  await copy(path,preserved,7)
  const db=new DatabaseSync(preserved,{readOnly:true})
  try{
    identity(db)
    const row=db.prepare('SELECT dirty,backup_hash FROM ic_live WHERE singleton=1').get()
    if(row?.dirty!==0)
      return {mode:'review-only',preserved}
    check(row.backup_hash && row.backup_hash===hash,'REVIEW')
  }finally{db.close()}
  check(digest(base)===hash&&!existsSync(base+'-wal'),'REVIEW')
  const restored=join(directory,'learn.db')
  check(!existsSync(restored+'-wal')&&!existsSync(restored+'-shm'),'EXISTS')
  await copy(base,restored,6)
  return {mode:'restored-copy',preserved,restored}
}
