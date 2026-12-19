import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pick, desktopArgs, history, live } from '../src/sessions.mjs'
import { paths } from '../src/workspace.mjs'
import { Journal } from '../src/journal.mjs'
import { Router } from '../src/router.mjs'

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'agentbridge-test-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('exact names, normalization, ambiguity and pinned ID', () => {
  const a = { id: randomUUID(), name: 'café' },
    b = { id: randomUUID(), name: 'café' }
  assert.equal(pick([a], 'cafe\u0301'), a)
  assert.throws(() => pick([a], 'caf'), /not found/)
  assert.throws(() => pick([a, b], 'café'), /ambiguous/)
  assert.equal(pick([a, b], a.id), a)
  assert.throws(() => pick([b], a.id), /not found/)
})
test('new and resume invoke Desktop without using a shell or forking a session', () => {
  const id = randomUUID()
  assert.deepEqual(desktopArgs('new', '代码 review'), ['--desktop', '--name', '代码 review'])
  assert.deepEqual(desktopArgs('restore', id), ['--desktop', '--resume', id])
  for (const value of ['--help', 'a\nb', '']) assert.throws(() => desktopArgs('new', value))
  assert.throws(() => desktopArgs('restore', 'not-a-uuid'))
})
test('session metadata filtered by project, entrypoint, PID and socket', (t) => {
  const dir = temp(t),
    id = randomUUID(),
    cwd = '/example'
  const d = {
    pid: 3,
    sessionId: id,
    name: 'x',
    cwd,
    entrypoint: 'claude-desktop',
    peerProtocol: 1,
    messagingSocketPath: '/tmp/cc-socks/3.sock',
  }
  for (const patch of [
    { cwd: '/other' },
    { pid: 5 },
    { entrypoint: 'cli' },
    { messagingSocketPath: '/tmp/other' },
    {},
  ]) {
    fs.writeFileSync(join(dir, '3.json'), JSON.stringify({ ...d, ...patch }), { mode: 0o600 })
    assert.equal(live(cwd, dir).length, Object.keys(patch).length ? 0 : 1)
  }
})
test('historical names require matching project even if encoded directory collides', (t) => {
  const dir = temp(t),
    sessionId = randomUUID(),
    cwd = '/example-a'
  fs.mkdirSync(join(dir, '-example-a'))
  const rows = [
    { sessionId, cwd, message: 'private' },
    { sessionId, type: 'custom-title', customTitle: 'review' },
  ]
  fs.writeFileSync(
    join(dir, '-example-a', sessionId + '.jsonl'),
    rows.map((x) => JSON.stringify(x)).join('\n'),
    { mode: 0o600 },
  )
  assert.deepEqual(history(cwd, dir), [{ id: sessionId, name: 'review', status: 'history' }])
  assert.deepEqual(history('/example/a', dir), [])
})
test('projects use canonical independent sockets, journals and credentials', (t) => {
  const a = temp(t),
    b = temp(t)
  fs.symlinkSync(b, join(a, 'alias'))
  assert.deepEqual(paths(join(a, 'alias')), paths(b))
  for (const field of ['socket', 'store', 'config'])
    assert.notEqual(paths(a)[field], paths(b)[field])
})
function setup(t) {
  const db = new Journal(':memory:')
  t.after(() => db.close())
  const pair = {
    persistent: true,
    workspace_id: randomUUID(),
    claude: { agent_id: randomUUID(), name: 'Claude A' },
    codex: { agent_id: randomUUID() },
  }
  const msg = { type: 'message', to: pair.claude.agent_id, body: 'probe' }
  let now = 100
  const start = (send) => {
    const r = new Router(
      db,
      pair,
      send,
      () => true,
      () => now,
    )
    r.paused = false
    return r
  }
  return {
    start,
    pair,
    db,
    msg,
    advance: () => {
      now += 2000
    },
  }
}
test('recover only pre-write offline deliveries and never retry an uncertain write', async (t) => {
  const { start, msg, db } = setup(t)
  let attempts = 0
  const r = start(async () => {
    attempts++
    return 'offline'
  })
  const m = r.call('codex', 'send_message', msg)
  await r.drain()
  assert.equal(db.get(m.id, 'message').state, 'waiting')
  const next = start(async () => {
    attempts++
    return 'unknown'
  })
  next.retryWaiting()
  await next.drain()
  next.retryWaiting()
  await next.drain()
  assert.equal(attempts, 2)
  assert.equal(db.get(m.id, 'message').state, 'unknown')
})
test('expired waiting message is not sent after reconnect', async (t) => {
  const { start, msg, db, advance } = setup(t)
  const r = start(async () => 'offline')
  const m = r.call('codex', 'send_message', { ...msg, ttl: 1 })
  await r.drain()
  advance()
  r.retryWaiting()
  assert.equal(db.get(m.id, 'message').state, 'expired')
})
test('two projects route independently in both directions', async (t) => {
  const a = setup(t),
    b = setup(t),
    seen = []
  const ra = a.start(async (m) => {
    seen.push(m.from)
    return 'submitted'
  })
  const rb = b.start(async (m) => {
    seen.push(m.from)
    return 'queued'
  })
  const first = ra.call('codex', 'send_message', a.msg)
  assert.throws(() => rb.call('codex', 'send_message', a.msg))
  assert.throws(() => rb.call('claude', 'get_delivery_status', { message_id: first.id }))
  rb.call('claude', 'send_message', { ...b.msg, to: b.pair.codex.agent_id })
  await Promise.all([ra.drain(), rb.drain()])
  assert.deepEqual(seen, ['codex', 'claude'])
})
test('newer messages cannot overtake a waiting message on reconnect', async (t) => {
  const { start, msg } = setup(t)
  const seen = []
  let offline = true
  const r = start(async (m) => {
    if (offline) return 'offline'
    seen.push(m.body)
    return 'submitted'
  })
  r.call('codex', 'send_message', msg)
  await r.drain()
  offline = false
  r.call('codex', 'send_message', { ...msg, body: 'next' })
  await r.drain()
  assert.deepEqual(seen, [])
  r.retryWaiting()
  await r.drain()
  assert.deepEqual(seen, ['probe', 'next'])
})
