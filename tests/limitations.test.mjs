import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Journal } from '../src/journal.mjs'
import { Router } from '../src/router.mjs'

const info = { kind: 'info', description: 'Only in-scope files reviewed' }
const blocking = { kind: 'blocking', description: 'Required integration check unavailable' }
function review(limitations, tests = ['unit tests passed'], verdict = 'pass') {
  const db = new Journal(':memory:')
  try {
    const target_agent = randomUUID(),
      target_commit = 'b'.repeat(40)
    const router = new Router(
      db,
      { claude: { agent_id: target_agent } },
      async () => assert.fail(),
      () => true,
    )
    router.paused = false
    const { task_id } = router.call('codex', 'start_review', {
      target_agent,
      target_commit,
      base_commit: 'a'.repeat(40),
      scope: 'demo',
    })
    const result = router.call('claude', 'submit_review', {
      task_id,
      round: 1,
      target_commit,
      findings: [],
      verdict,
      tests,
      limitations,
    })
    const task = router.call('codex', 'get_task_status', { task_id })
    assert.equal(result.task_state, task.state)
    assert.deepEqual(task.reviews[0].limitations, limitations)
    return task.state
  } finally {
    db.close()
  }
}
test('pass with evidence accepts empty or informational limitations for user review', () => {
  for (const items of [[], [info], [info, info]]) assert.equal(review(items), 'USER_ACCEPTANCE')
})
test('blocking and legacy limitations require human review even alongside notes', () => {
  for (const items of [[blocking], [info, blocking], ['unclassified'], [info, 'legacy']])
    assert.equal(review(items), 'HUMAN_REQUIRED')
})
test('notes do not override missing evidence or a human referral', () => {
  assert.equal(review([info], []), 'HUMAN_REQUIRED')
  assert.equal(review([info], ['checked'], 'needs_human'), 'HUMAN_REQUIRED')
})
test('reject invalid limitation kinds and blank descriptions', () => {
  for (const item of [
    { ...info, kind: 'unknown' },
    { ...info, description: '  ' },
    { ...info, extra: true },
  ])
    assert.throws(() => review([item]), { name: 'ZodError' })
})
