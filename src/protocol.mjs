import { z } from 'zod'
const id = z.uuid(),
  hash = z.string().regex(/^[0-9a-f]{40}$/),
  text = z.string().trim().min(1).max(4096)
const round = z.int().min(1).max(5),
  task = { task_id: id },
  version = { ...task, round, target_commit: hash }
const finding = z.strictObject({
  id: z.string().regex(/^F-\d{1,4}$/),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  file: z.string().regex(/^(?!\/)(?!.*\.\.)[\w./-]+$/),
  line: z.int().positive(),
  description: text,
  evidence: text,
  suggestion: text,
})
const limitation = z
  .union([
    z.strictObject({ kind: z.enum(['info', 'blocking']), description: text }),
    text, // Older reviewers sent unclassified strings. Keep them blocking.
  ])
  .describe(
    'Use info for scope notes, blocking for verification gaps. Legacy strings block acceptance.',
  )
export const tools = {
  list_agents: { workspace_id: id.optional() },
  get_agent_status: { agent_id: id },
  send_message: {
    to: id,
    type: z.enum([
      'message',
      'task.request',
      'task.result',
      'task.blocked',
      'task.done',
      'task.cancel',
    ]),
    body: text,
    message_id: id.optional(),
    reply_to: id.optional(),
    task_id: id.optional(),
    ttl: z.int().min(1).max(1800).optional(),
  },
  ack_message: { message_id: id },
  get_delivery_status: { message_id: id },
  read_messages: {
    inbox: z.boolean().optional().describe('Newest incoming envelopes first for this role'),
    task_id: id.optional(),
    cursor: z.int().nonnegative().optional(),
    limit: z.int().min(1).max(50).optional(),
  },
  start_review: {
    target_agent: id,
    base_commit: hash,
    target_commit: hash,
    scope: text,
    max_rounds: round.optional(),
  },
  submit_review: {
    ...version,
    findings: z.array(finding).max(20),
    verdict: z.enum(['pass', 'changes_requested', 'needs_human']),
    tests: z.array(text).max(8),
    limitations: z.array(limitation).max(8),
  },
  submit_revision: {
    ...task,
    round,
    new_commit: hash,
    addressed_findings: z
      .array(
        z.strictObject({
          id: text,
          status: z.enum(['fixed', 'rejected_with_evidence', 'needs_human']),
          evidence: text,
        }),
      )
      .max(20),
    test_results: text,
  },
  get_task_status: task,
  cancel_task: task,
}
export function parse(name, data) {
  if (
    !Object.hasOwn(tools, name) ||
    Buffer.byteLength(JSON.stringify(data)) > 16384 ||
    JSON.stringify(data).includes('\\u0000')
  )
    throw Error('invalid request')
  return z.strictObject(tools[name]).parse(data)
}
export const final = new Set([
  'DONE',
  'CANCELLED',
  'HUMAN_REQUIRED',
  'BLOCKED',
  'USER_ACCEPTANCE',
  'TIMED_OUT',
])
export const other = (p) => (p === 'codex' ? 'claude' : 'codex')
