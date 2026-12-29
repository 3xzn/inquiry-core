import {randomUUID} from 'node:crypto'
import {requireThat as check} from '../domain/schema.js'

export const tables=['line_feedback','question_set_items','question_sets','line_links',
  'understanding_grounds','understandings','grounds','events','contract_checks','message_feedback',
  'portrait','methods','materials','sessions']

const lineSQL=`SELECT u.id, u.status, a.session_id sid,a.message_id mid,a.kind,
  (SELECT previous FROM line_feedback WHERE line_id=u.id ORDER BY seq LIMIT 1) initial,
  (SELECT at FROM line_feedback WHERE line_id=u.id ORDER BY seq DESC LIMIT 1) at,
  (SELECT max(seq) FROM line_feedback WHERE line_id=u.id) last
  FROM understandings u LEFT JOIN events a ON a.id=u.answer_event_id`
const messageSQL='SELECT message_id id, session_id sid, verdict status, at, note FROM message_feedback'

// An answer is addressable even before the first verdict. The expected
// feedback row is absent, not an invented neutral vote.
const allMessages=messageSQL+` UNION ALL
  SELECT DISTINCT message_id,session_id,NULL,NULL,NULL FROM events a
  WHERE kind='answer' AND trim(message_id)<>''
    AND NOT EXISTS(SELECT 1 FROM message_feedback f WHERE f.message_id=a.message_id)`

function eligible(db,kind,r){
  if(!r.sid?.trim() || !r.id?.trim()) return false
  if(kind==='line') return r.mid?.trim() && r.kind==='answer' && r.status!=='superseded' &&
    !!db.prepare(`SELECT 1 FROM understandings u JOIN events q ON q.id=u.question_id
      WHERE u.id=? AND q.kind='question' AND q.source_kind='he_asked'`).get(r.id)
  const sessions=db.prepare("SELECT DISTINCT session_id FROM events WHERE kind='answer' AND message_id=?").all(r.id)
  return sessions.length===1 && sessions[0].session_id===r.sid
}

export function mapLegacy(db,session,message,pinnedOnly=false){
  if(session===undefined)db.exec(`CREATE TABLE ic_legacy(token TEXT PRIMARY KEY,kind TEXT NOT NULL,original TEXT NOT NULL,
    baseline TEXT NOT NULL,expected TEXT NOT NULL,target TEXT UNIQUE REFERENCES ic_log(id),
    UNIQUE(kind,original)) STRICT`)
  const mapped=[],unresolved=[]
  for(const [kind,sql] of [['message',allMessages],['line',lineSQL]]){
    let query=session===undefined?sql:'SELECT * FROM ('+sql+') WHERE sid=?'
    const params=session===undefined?[]:[session]
    if(message!==undefined){
      query+=kind==='line'?' AND mid=?':' AND id=?'
      params.push(message)
    }
    // Delivery can only reference existing pins. Still validate each returned
    // row against the live legacy tables, including revisions and ownership.
    if(pinnedOnly){
      query+=' AND id IN (SELECT original FROM ic_legacy WHERE kind=? AND target IS NOT NULL)'
      params.push(kind)
    }
    for(const row of db.prepare(query+' ORDER BY 1').all(...params)){
      const info={kind,id:row.id,session:row.sid,status:row.status,at:row.at}
      if(kind==='line')info.message=row.mid
      if(kind==='line')info.initial=row.initial??row.status
      if(!eligible(db,kind,row)){
        unresolved.push({...info,reason:'消息绑定缺失或有歧义、非本人发问或已被取代'})
        continue
      }
      if(session!==undefined){
        info.parts=kind==='line'
          ? db.prepare("SELECT connection,result FROM understandings WHERE id=?").all(row.id)
          : db.prepare("SELECT connection,result FROM events WHERE session_id=? AND message_id=? AND kind='answer' ORDER BY rowid").all(session,row.id)
      }
      const prior=db.prepare('SELECT * FROM ic_legacy WHERE kind=? AND original=?').get(kind,row.id)
      if(prior){
        check(JSON.stringify(current(db,prior))===prior.expected,'STALE')
        const base=JSON.parse(prior.baseline)
        check(base.sid===row.sid && base.mid===row.mid,'STALE')
        mapped.push({...info,status:base.status,at:base.at,target:prior.target,
          reference:{resource:kind,revision:prior.token,part:row.id,label:kind}})
        continue
      }
      const token=randomUUID(),body=JSON.stringify(row)
      db.prepare('INSERT INTO ic_legacy VALUES(?,?,?,?,?,NULL)').run(token,kind,row.id,body,kind==='message' && row.status===null?'null':body)
      mapped.push({...info,reference:{resource:kind,revision:token,part:row.id,label:kind}})
    }
  }
  return {mapped,unresolved}
}

function current(db,m){
  const line=m.kind==='line'
  const r=db.prepare(line?lineSQL+' WHERE u.id=?':messageSQL+' WHERE message_id=?').get(m.original)
  if(!r && !line) return null
  check(r && eligible(db,m.kind,r),'STALE')
  return r
}

// Only a trusted v6 provider may associate an opaque baseline with an actual target.
// Migration never synthesizes a click, a prior author or an occurrence time.
function write(db,event){
  const a=event.args
  if(event.op==='pin' && event.actor==='legacy.v6'){
    const match=db.prepare('UPDATE ic_legacy SET target=? WHERE token=? AND kind=? AND original=? AND target IS NULL')
      .run(event.id,a.revision,a.resource,a.part)
    check(match.changes===1,'STALE')
  }
  if(event.op!=='judge' || a.aspect!==null) return
  const m=db.prepare('SELECT * FROM ic_legacy WHERE target=?').get(a.target)
  if(!m || a.axis!==(m.kind==='line'?'understand':'endorse')) return
  const before=current(db,m)
  check(JSON.stringify(before)===m.expected,'STALE')
  const old=JSON.parse(m.baseline)
  check(eligible(db,m.kind,old),'STALE')
  if(m.kind==='line'){
    const status=a.value==='yes'?'confirmed':a.value==='no'?'rejected':
      (old.initial ?? old.status)==='open'?'open':'proposed'
    if(before.status!==status){
      db.prepare('INSERT INTO line_feedback(line_id,at,previous,status) VALUES(?,?,?,?)')
        .run(old.id,event.at,before.status,status)
      db.prepare('UPDATE understandings SET status=? WHERE id=?').run(status,old.id)
    }
  }else if(a.value==='clear'){
    db.prepare('DELETE FROM message_feedback WHERE message_id=? AND session_id=?').run(old.id,old.sid)
  }else{
    db.prepare(`INSERT INTO message_feedback(message_id,session_id,at,verdict,note) VALUES(?,?,?,?,'')
      ON CONFLICT(message_id) DO UPDATE SET at=excluded.at,verdict=excluded.verdict`)
      .run(old.id,old.sid,event.at,a.value==='yes'?'accepted':'rejected')
  }
  db.prepare('UPDATE ic_legacy SET expected=? WHERE token=?').run(JSON.stringify(current(db,m)),m.token)
}
function clear(db,projected,extra=[]){
  // Fail closed if a future plugin has persisted its own copies.
  const allowed=new Set([...tables,'ic_legacy','ic_space','ic_trial','ic_access','ic_link','ic_index','ic_receipt','ic_log'])
  if(projected)allowed.add("ic_local")
  for(const name of extra)allowed.add(name)
  const names=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()
  check(names.every(r=>allowed.has(r.name)),'REVIEW')
  db.exec('DELETE FROM ic_legacy')
  for(const name of tables)db.exec('DELETE FROM '+name)
}
// A verified import can carry a previous value without a prior Core operation.
function canClear(db,a){
  if(a.aspect!==null)return false
  const m=db.prepare('SELECT * FROM ic_legacy WHERE target=?').get(a.target)
  if(!m || m.expected!==m.baseline)return false
  const old=JSON.parse(m.baseline)
  return m.kind==='line' ? a.axis==='understand' && ['confirmed','rejected'].includes(old.status)
    : a.axis==='endorse' && ['accepted','rejected'].includes(old.status)
}
export const legacyBridge={write,clear,canClear}
