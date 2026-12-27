import {version, whole, isKey, requireThat, Fault, validateArgs, rights, writes} from '../domain/schema.js'
import {project} from '../domain/project.js'

const valid = condition=>requireThat(condition,'INVALID_SNAPSHOT')
function verify(e,seen,last,through) {
  valid(e && typeof e==='object')
  requireThat(e.v===version,'VERSION')
  valid(whole(e.seq) && last<e.seq && e.seq<=through && whole(e.at))
  valid([e.id,e.actor,e.writer,e.via].every(isKey) && !seen.has(e.id))
  valid(writes.includes(e.op) && rights.get(e.role)?.includes(e.op))
  try {validateArgs(e.op,e.args)} catch {valid(false)}
  const a=e.args
  const refs=e.op==='say' ? a.links.map(l=>l.id)
    : e.op==='judge' ? [a.target,a.aspect,a.prev]
    : e.op==='amend' ? [a.original,a.replacement,a.prev] : []
  valid(refs.every(id=>id===null || seen.has(id)))
}

export async function snapshot(port,{through=null,limit=100}={}) {
  validateArgs('read',{after:0,through,limit})
  const currentCut=through===null
  const items=[], seen=new Set()
  let after=0
  for (;;) {
    const response=await port({v:version,op:'read',args:{after,through,limit}})
    requireThat(response?.v===version,'VERSION')
    if (response.ok===false) throw new Fault(response.error)
    valid(response.ok===true)
    const page=response.result
    valid(whole(page?.through) && (through===null || through===page.through))
    valid(Array.isArray(page.items) && page.items.length<=limit)
    through=page.through
    let last=after
    for (const e of page.items) {
      verify(e,seen,last,through)
      seen.add(e.id)
      items.push(e)
      last=e.seq
    }
    if (page.next===null) {
      // A newly chosen upper bound is the last commit. Explicit historical
      // bounds may land in a gap between sequence numbers.
      valid(!currentCut || last===through)
      break
    }
    valid(page.next===last && last>after && last<through)
    after=last
  }
  return {through,items,...project(items)}
}
