import {openStore} from 'inquiry-core/core/sqlite'
import {openCore} from 'inquiry-core'

let core
let port

async function open({path, ticket}) {
  const store = openStore({path, mode: 'existing'})
  let instance
  try {
    instance = openCore({space: 'study', owner: 'me', store})
    port = await instance.connect(ticket)
    core = instance
    return process.pid
  } catch (error) {
    port = undefined
    try { await (instance ? instance.close() : store.close()) } catch {}
    throw error
  }
}

async function close() {
  const instance = core
  core = undefined
  port = undefined
  if (instance) await instance.close()
}

async function dispatch(op, payload) {
  if (op === 'open') return open(payload)
  if (op === 'run') {
    if (!port) throw Object.assign(new Error('尚未连接'), {code: 'NOT_OPEN'})
    return port(payload.command)
  }
  if (op === 'close') {
    await close()
    return true
  }
  throw new Error(`未知操作：${op}`)
}

function reply(message) {
  if (!process.connected) return
  try { process.send(message, () => {}) } catch {}
}

process.on('message', async ({id, op, payload}) => {
  try {
    reply({id, value: await dispatch(op, payload)})
  } catch (cause) {
    const error = {message: String(cause?.message ?? cause)}
    if (cause?.code) error.code = cause.code
    reply({id, error})
  }
})

process.on('disconnect', () => {
  close().catch(() => {}).finally(() => process.exit(0))
})
