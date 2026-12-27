export const version = '0.6'
export class Fault extends Error {
  constructor(code) { super(code); this.code = code }
}
export function requireThat(condition, code = 'INVALID') {
  if (!condition) throw new Fault(code)
}
export const tuple = (...fields) => JSON.stringify(fields)
export const position = (actor, a) => tuple(actor, a.target, a.aspect, a.axis)
export const isKey = x => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(x)
export const whole = x => Number.isSafeInteger(x) && x >= 0
export const text = (x, limit) => typeof x === 'string' && x.length <= limit && x.trim().length > 0
export const extension = name => name.startsWith('x.') && name.length > 2
export const writes = ['say','pin','judge','amend']
export const rights = new Map([
  ['owner',['say','judge','amend','read','head']],
  ['agent',['say','amend','read']], ['reader',['read']], ['provider',['read','pin']]
])

// Requirements describe the use made here, never a type constraint on an earlier event.
const pair = ['from','to']
export const requirements = new Map([
  ...['sameQuestion','continues','reopens','reframes','precedes'].map(k => [k,pair]),
  ['adoption',['adopts']],
  ['account',['responds','basis','connection','result']],
  ['application',['occasion','uses']],
  ['resolution',['settles']],
  ['case',['content','condition','intervention','response','outcome']],
  ['guidance',['scope','action']],
  ['synthesis',['basis']]
])
export const isRelation = kind => requirements.get(kind) === pair
const kinds = new Set([...requirements.keys(),'experience','difficulty','attempt','intent',
  'question','reason','use','intervention','other'])
const roles = new Set([...Array.from(requirements.values()).flat(),'about','evidence','limit',
  'challenges','promptedBy','by','dependsOn','requiresJudgment'])
const word = (x, known) => isKey(x) && (known.has(x) || extension(x))
const nullableKey = x => x === null || isKey(x)

export function shape(value, keys) {
  requireThat(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
  const fields = keys.split(' ')
  requireThat(Reflect.ownKeys(value).length === fields.length &&
    fields.every(name => Object.hasOwn(value,name)))
}

// Only accept JSON data. Never invoke a caller-supplied toJSON/getter or keep live arguments.
export function copyJSON(value, depth = 0) {
  requireThat(depth <= 6)
  if (value === null || ['string','boolean'].includes(typeof value) || Number.isFinite(value)) return value
  requireThat(typeof value === 'object')
  const array = Array.isArray(value)
  requireThat(Object.getPrototypeOf(value) === (array ? Array.prototype : Object.prototype))
  const keys = Reflect.ownKeys(value)
  requireThat(keys.length <= 64 && keys.every(k => typeof k === 'string'))
  if (array) requireThat(keys.length === value.length + 1)
  const result = array ? [] : {}
  for (const key of keys.sort()) {
    if (array && key === 'length') continue
    if (array) requireThat(String(Number(key)) === key && whole(Number(key)) && Number(key) < value.length)
    const entry = Object.getOwnPropertyDescriptor(value,key)
    requireThat(entry.enumerable && Object.hasOwn(entry,'value') && key !== '__proto__')
    result[key] = copyJSON(entry.value,depth+1)
  }
  return result
}

export function validateArgs(op,a) {
  if (op === 'read') {
    shape(a,'after through limit')
    requireThat(whole(a.after) && (a.through === null || whole(a.through) && a.after <= a.through))
    requireThat(whole(a.limit) && a.limit >= 1 && a.limit <= 100)
  } else if (op === 'pin') {
    shape(a,'resource revision part label')
    requireThat([a.resource,a.revision,a.part].every(v => text(v,512)) && text(a.label,200))
  } else if (op === 'say') {
    const origin = a && Object.hasOwn(a,'origin')
    shape(a,origin ? 'kind text links origin' : 'kind text links')
    requireThat(word(a.kind,kinds) && text(a.text,4000) && Array.isArray(a.links) && a.links.length <= 32)
    for (const link of a.links) {
      shape(link,'as id')
      requireThat(word(link.as,roles) && isKey(link.id))
    }
    if (origin) {
      const o = a.origin
      shape(o,'authority source revision part')
      requireThat(a.kind === 'experience' && !a.links.length && isKey(o.authority) &&
        [o.source,o.revision,o.part].every(x => text(x,512)))
    }
  } else if (op === 'judge' || op === 'head') {
    shape(a,op === 'head' ? 'target aspect axis' : 'target aspect axis value prev')
    requireThat(isKey(a.target) && nullableKey(a.aspect) && ['understand','endorse'].includes(a.axis))
    if (op === 'judge') requireThat(nullableKey(a.prev) && ['yes','no','clear'].includes(a.value))
  } else {
    requireThat(op === 'amend')
    shape(a,'original prev change replacement')
    requireThat(isKey(a.original) && nullableKey(a.prev) &&
      (a.change === 'withdraw' && a.replacement === null || a.change === 'replace' && isKey(a.replacement)))
  }
}
export function validate(input, grant) {
  const cmd = copyJSON(input)
  requireThat(cmd && typeof cmd === 'object')
  requireThat(cmd.v === version,'VERSION')
  const write = writes.includes(cmd.op)
  shape(cmd,write ? 'v op key args' : 'v op args')
  requireThat(write ? isKey(cmd.key) : ['read','head'].includes(cmd.op))
  const body = JSON.stringify(cmd)
  requireThat(new TextEncoder().encode(body).length <= 65536)
  requireThat(grant.allowed.includes(cmd.op),'DENIED')
  validateArgs(cmd.op,cmd.args)
  if (cmd.args.origin) requireThat(grant.role === 'owner' &&
    cmd.args.origin.authority === grant.originAuthority,'DENIED')
  return {cmd,body}
}
