// Offline rehearsal only. The source is opened read-only, and is never upgraded.
import {DatabaseSync,backup} from 'node:sqlite'
import {openSync,closeSync,mkdtempSync,readSync,statSync,lstatSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {requireThat as check,isKey} from '../domain/schema.js'
import {install} from '../sqlite/layout.js'
import {connectStorage} from '../sqlite/store.js'
import {graphV1} from './index.js'
import {legacyBridge,mapLegacy,tables} from './legacy.js'

function verify(db){
  check(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok','STORAGE')
  check(!db.prepare('PRAGMA foreign_key_check').get(),'STORAGE')
}
function layout(db){
  const n=db.prepare('PRAGMA user_version').get().user_version
  check(n===6 || n===7,'VERSION')
  const names=db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r=>r.name)
  check(tables.every(name=>names.includes(name)),'VERSION')
  if(n===7){
    check(['ic_space','ic_log','ic_index','ic_link','ic_legacy','ic_access','ic_receipt','ic_trial']
      .every(name=>names.includes(name)),'VERSION')
    check(db.prepare("SELECT 1 FROM ic_space WHERE layout=7 AND protocol='0.6'").get(),'VERSION')
  }else check(!names.some(name=>name.startsWith('ic_')),'VERSION')
  return n
}

export function openGraph(path,readGraph){
  check(isAbsolute(path) && typeof readGraph==='function')
  const db=new DatabaseSync(path,{readOnly:true})
  try{
    db.exec('PRAGMA query_only=ON; BEGIN')
    const schema=layout(db)
    return {schema,...graphV1(params=>readGraph(db,params)),close:()=>db.close()}
  }catch(error){db.close();throw error}
}

async function copy(source,target){
  const db=new DatabaseSync(source,{readOnly:true})
  try{
    verify(db)
    layout(db)
    closeSync(openSync(target,'wx'))
    await backup(db,target)
  }finally{db.close()}
  const out=new DatabaseSync(target,{readOnly:true})
  try{verify(out);return layout(out)}finally{out.close()}
}

function exclusive(path,fn,upgrade=true){
  const db=new DatabaseSync(path)
  try{
    db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=2000;'+(upgrade?'BEGIN EXCLUSIVE':'BEGIN IMMEDIATE'))
    const result=fn(db)
    if(upgrade)verify(db)
    db.exec('COMMIT')
    return result
  }catch(error){
    if(db.isTransaction)db.exec('ROLLBACK')
    throw error
  }finally{db.close()}
}

// Only for closed, offline v6 copies. Never hash a live source without its WAL.
function fingerprint(path){
  check(!statSync(path+'-wal',{throwIfNoEntry:false})?.size,'REVIEW')
  const hash=createHash('sha256'),buf=Buffer.alloc(128*1024)
  const fd=openSync(path,'r')
  try{
    let n
    while((n=readSync(fd,buf))>0)hash.update(buf.subarray(0,n))
    return hash.digest('hex')
  }finally{closeSync(fd)}
}

export async function prepareTrial({source,directory,owner,space}){
  check(isAbsolute(source)&&isAbsolute(directory)&&isKey(owner)&&isKey(space))
  const root=mkdtempSync(join(directory,'ic-trial-'))
  const base=join(root,'backup.db'),path=join(root,'learn.db')
  check(await copy(source,base)===6,'VERSION')
  check(await copy(base,path)===6,'VERSION')
  const run=randomUUID()
  writeFileSync(join(root,'trial.id'),JSON.stringify([run,owner,space]),{flag:'wx'})
  return resumeTrial({root,owner,space,run,backupHash:fingerprint(base),initialHash:fingerprint(path)})
}

// The installer keeps this descriptor outside the trial directory. Never
// accept a path, identity or digest supplied by a model or a web request.
export function resumeTrial({root,owner,space,run,backupHash,initialHash}){
  check(isAbsolute(root)&&[owner,space,run].every(isKey))
  check([backupHash,initialHash].every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)))
  const descriptor=Object.freeze({root,owner,space,run,backupHash,initialHash})
  const base=join(root,'backup.db'),path=join(root,'learn.db')
  check(readFileSync(join(root,'trial.id'),'utf8')===JSON.stringify([run,owner,space]),'DENIED')
  function checkBase(){check(fingerprint(base)===backupHash,'REVIEW')}
  function checkTrial(db){
    check(layout(db)===7 && db.prepare('SELECT 1 FROM ic_trial WHERE run=?').get(run),'VERSION')
    check(db.prepare('SELECT 1 FROM ic_space WHERE owner=? AND space=?').get(owner,space),'DENIED')
  }
  function upgrade({verifyMapping}={}){
    checkBase()
    const file=lstatSync(path)
    check(file.isFile()&&file.nlink===1,'REVIEW')
    return exclusive(path,db=>{
      check(layout(db)===6,'VERSION')
      check(fingerprint(path)===initialHash,'REVIEW')
      install(db,7,space,owner)
      db.exec('CREATE TABLE ic_trial(run TEXT PRIMARY KEY,erased INTEGER NOT NULL DEFAULT 0,edited INTEGER NOT NULL DEFAULT 0) STRICT')
      db.prepare('INSERT INTO ic_trial(run) VALUES(?)').run(run)
      // A teaching-only change also rules out automatic rollback, even if no
      // new Core fact was recorded. Keep its provenance in the original tables.
      for(const table of [...tables,'ic_access'])for(const op of ['INSERT','UPDATE','DELETE']){
        db.exec(`CREATE TRIGGER trial_${table}_${op} AFTER ${op} ON ${table}
          BEGIN UPDATE ic_trial SET edited=1 WHERE edited=0; END`)
      }
      const report=mapLegacy(db)
      if(verifyMapping)check(verifyMapping(structuredClone(report))===true,'REVIEW')
      verify(db)
      db.exec('PRAGMA user_version=7')
      checkTrial(db)
      return report
    })
  }
  function openStore({projection}={}){
    const db=new DatabaseSync(path,{readOnly:true})
    try{checkTrial(db)}finally{db.close()}
    return connectStorage({path,mode:'existing',projection},{
      write:legacyBridge.write,
      canClear:legacyBridge.canClear,
      erased:db=>db.exec('UPDATE ic_trial SET erased=1'),
      clear(db,projected){
        legacyBridge.clear(db,projected)
        db.exec('UPDATE ic_trial SET erased=1')
      }
    })
  }
  // No in-place downgrade. A new recovery directory also keeps interrupted
  // attempts from replacing a working copy. All trial writers must be stopped.
  async function recover(){
    const dir=mkdtempSync(join(root,'recovery-'))
    const preserved=join(dir,'preserved.db')
    const n=await copy(path,preserved)
    if(n===7){
      const db=new DatabaseSync(preserved,{readOnly:true})
      try{
        checkTrial(db)
        const changed=db.prepare('SELECT count(*) n FROM ic_log').get().n
        if(changed || db.prepare('SELECT erased OR edited AS dirty FROM ic_trial').get().dirty){
          return {mode:'review-only',preserved,changed}
        }
      }finally{db.close()}
    }else if(fingerprint(path)!==initialHash){
      return {mode:'review-only',preserved,changed:0}
    }
    checkBase()
    const restored=join(dir,'learn.db'),pending=join(dir,'pending.db')
    check(await copy(base,pending)===6,'VERSION')
    check(fingerprint(pending)===initialHash,'REVIEW')
    renameSync(pending,restored)
    return {mode:'restored-copy',preserved,restored}
  }
  function teaching(){
    const db=new DatabaseSync(path,{readOnly:true})
    let epoch
    try{
      checkTrial(db)
      epoch=db.prepare('SELECT epoch FROM ic_space').get().epoch
    }finally{db.close()}
    function validate(conn){
      checkTrial(conn)
      const meta=conn.prepare('SELECT * FROM ic_space').get()
      check(meta.epoch===epoch && meta.space===space && meta.owner===owner,'RESET')
      check(conn.prepare('SELECT erased FROM ic_trial').get().erased===0,'RESET')
      return true
    }
    function catalog(session){
      check(typeof session==='string' && session.trim())
      return exclusive(path,conn=>{validate(conn);return mapLegacy(conn,session)},false)
    }
    return Object.freeze({path,validate,catalog})
  }
  return {root,path,base,descriptor,upgrade,openStore,recover,teaching}
}
