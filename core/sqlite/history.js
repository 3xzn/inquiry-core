import {columns} from '../domain/history.js'

const expressions=Object.fromEntries(Object.entries(columns).map(([key,path])=>
  [key,`json_extract(body,'$.${path}')`]))
expressions.revision="coalesce(json_extract(body,'$.args.revision'),json_extract(body,'$.args.origin.revision'))"

// Only the fixed field list above can contribute SQL. Do not retain a
// prepared statement per caller, filter permutation or input value.
export function filteredPage(db,filter,after,through,count){
  const where=['seq>?','seq<=?'],params=[after,through]
  for(const [key,expr] of Object.entries(expressions)){
    if(!Object.hasOwn(filter,key))continue
    const op=key==='since'?'>=':key==='until'?'<':'='
    // Use the same JSON decoding on both sides. Binding a JS string directly
    // replaces lone UTF-16 surrogates with U+FFFD and can select another source.
    const value=filter[key]
    const encoded=typeof value==='string'
    where.push(expr+op+(encoded?"json_extract(?,'$')":'?'))
    params.push(encoded?JSON.stringify(value):value)
  }
  return db.prepare('SELECT body FROM ic_log WHERE '+where.join(' AND ')+' ORDER BY seq LIMIT ?')
    .all(...params,count).map(row=>JSON.parse(row.body))
}

// Optional: these cost space and write time. Never add to an existing file
// implicitly. Partial indexes keep unrelated events out of source lookups.
export function installHistoryIndexes(db){
  for(const key of ['actor','via','writer','since','resource','source']){
    const expr=expressions[key]
    const condition=['resource','source'].includes(key)?' WHERE '+expr+' IS NOT NULL':''
    db.exec(`CREATE INDEX IF NOT EXISTS ic_history_${key} ON ic_log(${expr},seq)${condition}`)
  }
}
