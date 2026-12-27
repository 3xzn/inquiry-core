import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from 'inquiry-core/core/sqlite'
import {openCore, snapshot, version} from 'inquiry-core'

const TIMEOUT = 5_000
const grant = via => ({actor: 'me', role: 'owner', via, writer: via, allowed: ['say', 'judge', 'read']})
const write = (op, key, args) => ({v: version, op, key, args})

function within(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`超时：${label}`)), ms)
    Promise.resolve(promise).then(value => {
      clearTimeout(timer)
      resolve(value)
    }, error => {
      clearTimeout(timer)
      reject(error)
    })
  })
}

async function waitExit(exit, ms) {
  try { await within(exit, ms, '等待子进程退出'); return true } catch { return false }
}

function launch() {
  const child = fork(new URL('./worker.mjs', import.meta.url), [], {
    execArgv: [], stdio: ['ignore', 'inherit', 'inherit', 'ipc']
  })
  const pending = new Map()
  let nextId = 0
  let exited = false
  let finish
  const exit = new Promise(resolve => { finish = resolve })
  const settle = reason => {
    if (exited) return
    exited = true
    for (const p of pending.values()) p.reject(reason)
    pending.clear()
    finish()
  }
  child.on('exit', (code, signal) => settle(new Error(`子进程已退出（${code ?? signal}）`)))
  child.on('error', error => {
    for (const p of pending.values()) p.reject(error)
    pending.clear()
    if (child.pid === undefined) settle(error)
  })
  child.on('message', message => {
    const p = pending.get(message?.id)
    if (!p) return
    pending.delete(message.id)
    if (!message.error) return p.resolve(message.value)
    const error = new Error(message.error.message ?? String(message.error))
    if (message.error.code) error.code = message.error.code
    p.reject(error)
  })
  function call(op, payload, ms = TIMEOUT) {
    if (exited || !child.connected) return Promise.reject(new Error('子进程不可用'))
    return within(new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, {resolve, reject})
      try {
        child.send({id, op, payload}, error => {
          if (!error || !pending.has(id)) return
          pending.delete(id)
          reject(error)
        })
      } catch (error) {
        pending.delete(id)
        reject(error)
      }
    }), ms, `子进程 ${op}`)
  }
  async function stop() {
    if (!exited) {
      try { await call('close', undefined, 1_000) } catch {}
      if (child.connected) { try { child.disconnect() } catch {} }
      if (!(await waitExit(exit, 1_000))) {
        try { child.kill('SIGKILL') } catch {}
        await waitExit(exit, 1_000)
      }
    }
  }
  return {call, stop}
}

test('两个真实进程共用 SQLite：并发判断一项成功一项 STALE，撤权后旧回执 RESET', {timeout: 20_000}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'inquiry-core-process-'))
  const path = join(root, 'study.db')
  let store, parent
  const workers = []
  t.after(async () => {
    await Promise.all(workers.map(w => w.stop()))
    try {
      if (parent) await within(parent.close(), 2_000, '关闭父实例')
      else if (store) await within(store.close(), 2_000, '关闭存储')
    } catch {}
    rmSync(root, {recursive: true, force: true, maxRetries: 5, retryDelay: 100})
  })

  store = openStore({path, mode: 'create'})
  parent = openCore({space: 'study', owner: 'me', store})
  const seed = await parent.connect(await parent.issue(grant('setup')))
  const targetReply = await seed(write('say', 'seed', {kind: 'other', text: '并发判断的目标', links: []}))
  assert.equal(targetReply.ok, true, targetReply.error)
  assert.equal(targetReply.v, version)
  const target = targetReply.result.id

  const tickets = [await parent.issue(grant('desk')), await parent.issue(grant('phone'))]
  const clients = tickets.map(launch)
  workers.push(...clients)
  const pids = await Promise.all(clients.map((c, i) => c.call('open', {path, ticket: tickets[i]})))
  assert.equal(new Set(pids).size, 2)
  assert.ok(!pids.includes(process.pid))

  const commands = [
    write('judge', 'tap.desk', {target, aspect: null, axis: 'endorse', value: 'yes', prev: null}),
    write('judge', 'tap.phone', {target, aspect: null, axis: 'endorse', value: 'no', prev: null})
  ]
  const results = await Promise.all(clients.map((c, i) => c.call('run', {command: commands[i]})))
  assert.equal(results.filter(r => r.ok).length, 1, JSON.stringify(results))
  const won = results.findIndex(r => r.ok)
  const lost = 1 - won
  assert.deepEqual(results[lost], {v: version, ok: false, error: 'STALE'})
  const winner = results[won]
  assert.equal(winner.v, version)
  assert.equal(winner.result.op, 'judge')
  assert.equal(winner.result.args.target, target)
  assert.equal(winner.result.args.prev, null)
  assert.equal(winner.result.via, ['desk', 'phone'][won])

  const before = await snapshot(seed)
  assert.equal(before.through, 2)
  assert.equal(winner.result.seq, 2)
  assert.deepEqual(before.heads, [winner.result.id])
  assert.deepEqual(before.items.filter(e => e.op === 'judge').map(e => e.id), [winner.result.id])

  for (const ticket of tickets) await parent.revoke(ticket)
  const after = await Promise.all(clients.map((c, i) => c.call('run', {command: commands[i]})))
  for (const reply of after) assert.deepEqual(reply, {v: version, ok: false, error: 'RESET'})
  assert.deepEqual(await snapshot(seed), before)
})
