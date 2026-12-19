import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as uuid } from 'node:crypto'
import { Journal } from '../src/journal.mjs'
import { Router } from '../src/router.mjs'
const pair = { workspace_id: uuid(), codex: { agent_id: uuid() }, claude: { agent_id: uuid() } }
const to = pair.claude.agent_id,
  sha = (n) => String(n).repeat(40)
const start = { target_agent: to, scope: 'demo', base_commit: sha(0), target_commit: sha(1) }
const msg = { to, type: 'message', body: 'ping' }
function env(send = async () => 'submitted', compare = () => true) {
  const db = new Journal(':memory:')
  let now = 100
  const r = new Router(db, pair, send, compare, () => now)
  r.paused = false
  const c = (n, a) => r.call('codex', n, a),
    a = (n, x) => r.call('claude', n, x)
  const begin = (x = {}) => c('start_review', { ...start, ...x }).task_id
  const review = (task_id, round, pass = false) =>
    a('submit_review', {
      task_id,
      round,
      target_commit: sha(round),
      findings: pass
        ? []
        : [
            {
              id: 'F-1',
              severity: 'high',
              file: 'demo/count.mjs',
              line: round,
              description: 'bug',
              suggestion: 'fix',
              evidence: 'proof',
            },
          ],
      verdict: pass ? 'pass' : 'changes_requested',
      tests: ['ok'],
      limitations: [],
    })
  const fix = (task_id, round) =>
    c('submit_revision', {
      task_id,
      round,
      new_commit: sha(round + 1),
      addressed_findings: [{ id: 'F-1', status: 'fixed', evidence: 'test' }],
      test_results: 'ok',
    })
  return { db, r, c, a, begin, review, fix, tick: (n) => (now += n) }
}
test('three rounds stop at human acceptance', async () => {
  const { r, db, c, begin, review, fix } = env(),
    id = begin()
  await r.drain()
  for (let i = 1; i <= 2; i++) {
    review(id, i)
    await r.drain()
    fix(id, i)
    await r.drain()
  }
  review(id, 3, true)
  await r.drain()
  assert.equal(c('get_task_status', { task_id: id }).state, 'USER_ACCEPTANCE')
  assert.equal(db.list('message').length, 6)
  assert.throws(() => review(id, 3, true))
})
test('reject stale commit and duplicate verdict', async () => {
  const { r, begin, review, db } = env(),
    id = begin()
  await r.drain()
  const t = db.get(id, 'task')
  t.target_commit = sha(4)
  db.save('task', t)
  assert.throws(() => review(id, 1))
  t.target_commit = sha(1)
  db.save('task', t)
  review(id, 1)
  assert.throws(() => review(id, 1))
  assert.equal(db.list('message').length, 2)
})
test('limit and timeout', async () => {
  const { r, begin, review, c, tick } = env(),
    id = begin({ max_rounds: 1 })
  await r.drain()
  assert.equal(review(id, 1).task_state, 'HUMAN_REQUIRED')
  const task_id = begin()
  tick(1800001)
  assert.equal(c('get_task_status', { task_id }).reason, 'timeout')
})
test('cancel before drain', async () => {
  let calls = 0
  const { r, c, begin } = env(async () => {
    calls++
  })
  c('cancel_task', { task_id: begin() })
  await r.drain()
  assert.equal(calls, 0)
})
test('pause, expiration, uncertain restart', async () => {
  const { r, c, db, tick } = env()
  r.paused = true
  assert.throws(() => c('send_message', msg))
  r.paused = false
  const m = c('send_message', { ...msg, ttl: 1 })
  tick(1100)
  await r.drain()
  assert.equal(db.get(m.id, 'message').state, 'expired')
  const next = c('send_message', msg)
  const r2 = new Router(
    db,
    pair,
    () => assert.fail(),
    undefined,
    () => 1200,
  )
  assert.ok(r2.paused)
  assert.equal(db.get(next.id, 'message').state, 'unknown')
})
test('deduplicate and reject conflicting message', async () => {
  const { r, c, a, db } = env(),
    x = { ...msg, message_id: uuid() }
  c('send_message', x)
  await r.drain()
  assert.equal(c('send_message', x).state, 'submitted')
  assert.throws(() => c('send_message', { ...x, body: 'other' }))
  assert.throws(() => c('ack_message', { message_id: x.message_id }))
  assert.equal(a('ack_message', { message_id: x.message_id }).state, 'acknowledged')
  assert.equal(db.list('message').length, 1)
})
test('fail closed for schema, sender, cross-project and oversized payload', () => {
  const { c, r, db } = env()
  for (const extra of [
    { to: uuid() },
    { type: 'review.request' },
    { body: 'x'.repeat(17000) },
    { ttl: 0 },
    { from: 'admin' },
    { body: '\x00' },
  ])
    assert.throws(() => c('send_message', { ...msg, ...extra }))
  assert.throws(() => r.call('admin', 'send_message', msg))
  assert.equal(db.list('message').length, 0)
})
test('failed, refused, unknown are distinct and never automatically resent', async () => {
  for (const state of ['failed', 'refused', 'unknown']) {
    let count = 0
    const { r, c, db } = env(async () => {
      count++
      return state
    })
    const m = c('send_message', msg)
    await r.drain()
    await r.drain()
    assert.equal(count, 1)
    assert.equal(db.get(m.id, 'message').state, state)
  }
})
test('one writer per workspace', () => {
  const { begin } = env()
  begin()
  assert.throws(() => begin())
})
test('busy drain handles concurrent sends exactly once locally', async () => {
  let count = 0
  const { r, c } = env(async () => {
    count++
    await new Promise((resolve) => setImmediate(resolve))
    return 'queued'
  })
  c('send_message', msg)
  const active = r.drain()
  c('send_message', msg)
  await r.drain()
  await active
  assert.equal(count, 2)
})
