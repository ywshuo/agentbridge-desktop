import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Journal } from '../src/journal.mjs'
import { Router } from '../src/router.mjs'
import { grant, epoch } from '../src/trust.mjs'

function env(t, from = 'codex') {
  const agent = () => ({ id: randomUUID(), agent_id: randomUUID(), verified: true })
  const pair = { persistent: true, workspace_id: randomUUID(), codex: agent(), claude: agent() }
  const db = new Journal(':memory:')
  t.after(() => db.close())
  let now = 100
  const start = () => {
    const r = new Router(
      db,
      pair,
      async () => 'submitted',
      () => true,
      () => now,
    )
    r.paused = false
    return r
  }
  let r = start()
  const to = from === 'codex' ? 'claude' : 'codex'
  const ask = (type = 'task.request') =>
    r.call(from, 'send_message', { to: pair[to].agent_id, type, body: 'translate', ttl: 5 })
  const pending = (role = to) =>
    r.call(role, 'list_agents', {}).find((a) => a.provider === role).trusted_questions
  const answer = (item, role = to) =>
    r.call(role, 'send_message', {
      to: pair[role === to ? from : to].agent_id,
      type: 'task.result',
      ...item,
      body: 'answer',
    })
  return {
    pair,
    ask,
    answer,
    pending,
    from,
    db,
    drain: () => r.drain(),
    restart: () => {
      r = start()
    },
    expire: () => {
      now += 6000
    },
  }
}
for (const role of ['codex', 'claude'])
  test(role + ' request permits a single correlated reply across restart', async (t) => {
    const e = env(t, role)
    e.pair.trust = grant(e.pair)
    const m = e.ask()
    assert.deepEqual(e.pending(), [])
    await e.drain()
    e.restart()
    const [item] = e.pending()
    assert.deepEqual(item, { task_id: m.task_id, reply_to: m.id, body: m.body })
    assert.throws(() => e.answer(item, role))
    assert.throws(() => e.answer({ ...item, reply_to: randomUUID() }))
    const result = e.answer(item)
    assert.equal(result.task_state, 'DONE')
    await e.drain()
    assert.deepEqual(e.pending(), [])
    assert.deepEqual(e.pending(role), [])
    assert.throws(() => e.answer(item))
    assert.equal(e.db.list('message').length, 2)
  })
test('trust is opt-in, nonretroactive and pinned to both sessions', async (t) => {
  const e = env(t)
  e.ask()
  await e.drain()
  assert.equal(e.pending(), undefined)
  e.pair.trust = grant(e.pair)
  e.ask('message')
  await e.drain()
  assert.deepEqual(e.pending(), [])
  for (const p of ['codex', 'claude']) {
    const copy = structuredClone(e.pair)
    copy[p].id = randomUUID()
    assert.equal(epoch(copy), undefined)
  }
})
test('revocation and renewed trust cannot resurrect prior permission', async (t) => {
  const e = env(t)
  e.pair.trust = grant(e.pair)
  e.ask()
  await e.drain()
  const [item] = e.pending()
  delete e.pair.trust
  assert.throws(() => e.answer(item))
  e.pair.trust = grant(e.pair)
  assert.deepEqual(e.pending(), [])
  assert.throws(() => e.answer(item))
})
test('offline endpoints and expired questions have no automatic reply ticket', async (t) => {
  const e = env(t)
  e.pair.trust = grant(e.pair)
  e.ask()
  await e.drain()
  const [item] = e.pending()
  e.pair.codex.verified = false
  assert.equal(e.pending(), undefined)
  assert.throws(() => e.answer(item))
  e.pair.codex.verified = true
  e.expire()
  assert.deepEqual(e.pending(), [])
  assert.throws(() => e.answer(item))
})
