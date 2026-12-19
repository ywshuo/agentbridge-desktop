import { randomUUID } from 'node:crypto'
import { requireThat as ok } from './review.mjs'

export function grant(pair) {
  ok(
    pair.persistent === true && pair.workspace_id && pair.codex.id && pair.claude.id,
    'persistent binding required',
  )
  return {
    epoch: randomUUID(),
    workspace: pair.workspace_id,
    codex: pair.codex.id,
    claude: pair.claude.id,
  }
}
export function epoch(pair) {
  const g = pair.trust
  if (
    pair.persistent &&
    g?.epoch &&
    g.workspace === pair.workspace_id &&
    g.codex === pair.codex.id &&
    g.claude === pair.claude.id
  )
    return g.epoch
}
export function eligible(pair, role, t, m, now) {
  return (
    !!epoch(pair) &&
    t.replyEpoch === epoch(pair) &&
    t.state === 'REQUESTED' &&
    t.reviewer === role &&
    t.developer === m.from &&
    t.last === m.id &&
    t.id === m.task_id &&
    m.type === 'task.request' &&
    m.to === role &&
    m.workspace_id === pair.workspace_id &&
    t.deadline > now &&
    m.expires_at > now &&
    ['submitted', 'queued', 'acknowledged'].includes(m.state)
  )
}
