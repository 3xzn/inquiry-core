// The caller supplies the trusted v1 query, never a live database or plugin instance.
// Keep source IDs, exact fields and off-page endpoints. Never construct learner judgments.
const check = ok => { if (!ok) throw Error('INVALID_GRAPH_V1') }
const cursor = x => x === null || Number.isSafeInteger(x) && x >= 0
const key = x => typeof x === 'string' && x.length>0
const fields = new Set(['version','nodes','edges','nextOffset','nextEdgeOffset'])
const nodes = new Set(['id','kind','at','sessionId','object','status','label','data',
  'recordedDomains','inferredDomains','primaryDomain','domains'])
const edges = new Set(['from','to','kind','note','ref'])

const details = {
  line: 'question_id answer_event_id connection result open note source legacy span_start span_end',
  ground: 'kind content source note',
  set: 'name note updated_at',
  material: 'title usage reliability caveats',
  event: 'question quote quote_start quote_end intent object_type source_kind form situation response grounds connection result open message_id'
}

function copy(record,known) {
  check(record && typeof record==='object' && !Array.isArray(record))
  // SQLite's null-prototype records must survive comparison to the original query.
  const clone = Object.create(Object.getPrototypeOf(record) === null ? null : Object.prototype)
  for (const name of Object.keys(record)) {
    if (!known || known.has(name)) {
      Object.defineProperty(clone,name,{value:record[name],writable:true,enumerable:true,configurable:true})
    }
  }
  return clone
}
function pageOf(page,params) {
  if (page?.version !== 1) throw Error('VERSION')
  check(Array.isArray(page.nodes) && Array.isArray(page.edges))
  check(page.nodes.length <= 100 && page.edges.length <= 500)
  const out=copy(page,fields)
  for (const [name,offset] of [['nextOffset','offset'],['nextEdgeOffset','edgeOffset']]) {
    check(cursor(out[name]) && (out[name] === null || out[name] > Number(params[offset] ?? 0)))
  }
  const found=new Set()
  out.nodes=page.nodes.map(node=>{
    check(key(node?.id) && key(node.kind) && !found.has(node.id))
    found.add(node.id)
    const record=copy(node,nodes)
    for (const name of ['domains','recordedDomains','inferredDomains']) {
      if (Object.hasOwn(record,name)) {
        check(Array.isArray(record[name]) && record[name].every(x=>typeof x==='string'))
        record[name]=[...record[name]]
      }
    }
    if (params.detail!=='full') delete record.data
    else if (record.data!=null) {
      const keys=Object.hasOwn(details,node.kind) ? details[node.kind] : details.event
      record.data=copy(record.data,new Set(keys.split(' ')))
    }
    return record
  })
  out.edges=page.edges.map(edge=>{
    check(key(edge?.kind) && key(edge.from) && key(edge.to))
    check(found.has(edge.from) || found.has(edge.to))
    return copy(edge,edges)
  })
  return out
}

export function graphV1(read) {
  if (typeof read !== 'function') throw TypeError('Expected a trusted graph v1 reader')
  const graph=(params={})=>pageOf(read({...params}),params)
  // For inspection of a legacy page. A source tag is caller-assigned, never inferred
  // from the author, host session or wall clock. No global completeness is claimed.
  function inspect(source,params={}) {
    check(key(source))
    const page=graph(params)
    return {
      source, page,
      references:page.nodes.map(n=>({source,version:1,id:n.id,kind:n.kind})),
      outside:[...new Set(page.edges.flatMap(e=>[e.from,e.to]))]
        .filter(id=>!page.nodes.some(n=>n.id===id))
    }
  }
  return Object.freeze({graph,inspect})
}
