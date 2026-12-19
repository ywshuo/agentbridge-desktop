import { epoch, eligible } from './trust.mjs'
import { randomUUID as uuid } from 'node:crypto'
import { parse, other, final } from './protocol.mjs'
import { transition, compare, requireThat as ok } from './review.mjs'
export class Router {
  constructor(db, pair, send, compareCommits = compare, now = Date.now) {
    Object.assign(this, { db, pair, send, compareCommits, now, paused: true })
    db.prune(now())
    db.tx(() => {
      for (const m of db.list('message')) {
        if (m.state !== 'pending') continue
        m.state = this.pair.persistent && m.attempted_at === undefined ? 'waiting' : 'unknown'
        db.save('message', m)
      }
    })
  }
  members() {
    return ['codex', 'claude'].map((p) => ({
      provider: p,
      agent_id: this.pair[p].agent_id,
      display_name: this.pair[p].name || 'bridge-' + p,
      workspace_id: this.pair.workspace_id,
      status: this.pair[p].status ?? 'unknown',
      last_seen: this.pair[p].last_seen ?? null,
      endpoint_type: p === 'codex' ? 'codex-queue' : 'claude-inbox',
      desktop_verified: this.pair[p].verified === true,
    }))
  }
  directory(role) {
    const rows = this.members()
    if (!epoch(this.pair) || this.paused || !rows.every((x) => x.desktop_verified)) return rows
    const self = rows.find((x) => x.provider === role)
    self.trusted_questions = []
    for (const t of this.db.list('task')) {
      if (t.state !== 'REQUESTED' || t.reviewer !== role || !t.replyEpoch) continue
      const m = this.db.get(t.last, 'message')
      if (eligible(this.pair, role, t, m, this.now())) {
        self.trusted_questions.push({ task_id: t.id, reply_to: m.id, body: m.body })
      }
    }
    return rows
  }
  expire() {
    for (const t of this.db.list('task'))
      if (!final.has(t.state) && t.deadline <= this.now()) {
        t.state = 'HUMAN_REQUIRED'
        t.reason = 'timeout'
        this.db.save('task', t)
      }
    for (const m of this.db.list('message'))
      if (m.expires_at <= this.now() && ['waiting', 'pending'].includes(m.state)) {
        m.state = 'expired'
        this.db.save('message', m)
      }
  }
  call(p, name, input) {
    ok(['codex', 'claude'].includes(p), 'unauthorized')
    const a = parse(name, input),
      q = other(p),
      db = this.db,
      now = this.now()
    this.expire()
    return db.tx(() => {
      const task = () => db.get(a.task_id, 'task')
      const message = () => db.get(a.message_id, 'message')
      switch (name) {
        case 'list_agents':
          return !a.workspace_id || a.workspace_id === this.pair.workspace_id
            ? this.directory(p)
            : []
        case 'get_agent_status':
          return this.members().find((x) => x.agent_id === a.agent_id) ?? null
        case 'get_delivery_status':
          return message()
        case 'get_task_status':
          return task()
        case 'read_messages': {
          const n = a.cursor ?? 0,
            rows = db
              .list('message')
              .filter(
                (m) =>
                  (!a.task_id || m.task_id === a.task_id) &&
                  (!a.inbox || (m.to === p && m.workspace_id === this.pair.workspace_id)),
              )
          if (a.inbox) rows.reverse()
          const data = rows.slice(n, n + (a.limit ?? 10))
          return { data, cursor: n + data.length < rows.length ? n + data.length : null }
        }
        case 'cancel_task': {
          const t = task()
          ok(!['DONE', 'CANCELLED'].includes(t.state))
          t.state = 'CANCELLED'
          return db.save('task', t)
        }
        case 'ack_message': {
          const m = message()
          ok(
            m.to === p && m.expires_at > now && !['failed', 'expired', 'refused'].includes(m.state),
          )
          if (m.state !== 'completed') {
            m.state = 'acknowledged'
            db.save('message', m)
          }
          if (m.task_id) {
            const t = db.get(m.task_id, 'task')
            if (t.last === m.id) {
              t.state =
                { REVIEW_REQUESTED: 'REVIEWING', CHANGES_REQUESTED: 'FIXING' }[t.state] ?? t.state
              db.save('task', t)
            }
          }
          return m
        }
      }
      ok(!this.paused, 'paused')
      const fresh = () => ({
        id: uuid(),
        created_at: now,
        deadline: now + 1800000,
        developer: p,
        reviewer: q,
        count: 0,
        round: 1,
      })
      let t, type, body, reply
      if (name === 'send_message') {
        ok(a.to === this.pair[q].agent_id, 'unpaired target')
        if (a.message_id) {
          const old = db.list('message').find((m) => m.id === a.message_id)
          if (old) {
            ok(old.from === p && old.request === JSON.stringify(a), 'conflicting ID')
            return old
          }
        }
        type = a.type
        body = a.body
        if (type === 'task.request') {
          ok(!a.task_id && !a.reply_to)
          t = { ...fresh(), state: 'REQUESTED', replyEpoch: epoch(this.pair) }
        } else if (type === 'message') {
          ok(!a.task_id && !a.reply_to)
        } else {
          t = task()
          ok(t.state === 'REQUESTED' && t.last === a.reply_to)
          ok(type === 'task.cancel' ? p === t.developer : p === t.reviewer)
          if (t.replyEpoch && type !== 'task.cancel') {
            ok(
              this.pair.codex.verified &&
                this.pair.claude.verified &&
                eligible(this.pair, p, t, db.get(t.last, 'message'), now),
              'reply authorization expired or request not delivered',
            )
          }
          t.state =
            type === 'task.blocked' ? 'BLOCKED' : type === 'task.cancel' ? 'CANCELLED' : 'DONE'
          if (type === 'task.cancel') return db.save('task', t)
        }
      } else if (name === 'start_review') {
        ok(a.target_agent === this.pair[q].agent_id, 'unpaired target')
        ok(!db.list('task').some((x) => !final.has(x.state)), 'workspace busy')
        ok(this.compareCommits(a.base_commit, a.target_commit), 'no changes')
        t = {
          ...fresh(),
          ...a,
          max_rounds: a.max_rounds ?? 3,
          state: 'REVIEW_REQUESTED',
          reviews: [],
          revisions: [],
          resolved: [],
          stale: 0,
        }
        type = 'review.request'
        body = JSON.stringify(a)
      } else {
        t = task()
        const review = name === 'submit_review'
        transition(t, p, a, review, this.compareCommits)
        type = review ? 'review.result' : 'review.revision'
        body = JSON.stringify(a)
      }
      if (t?.last) {
        reply = db.get(t.last, 'message')
        ok(
          reply.to === p &&
            reply.expires_at > now &&
            !['expired', 'failed', 'refused'].includes(reply.state),
        )
        reply.state = 'completed'
        db.save('message', reply)
      }
      if (t && t.count >= 30) {
        t.state = 'HUMAN_REQUIRED'
        return db.save('task', t)
      }
      const id = a.message_id ?? uuid()
      const m = {
        version: 1,
        id,
        message_id: id,
        conversation_id: t?.id ?? id,
        workspace_id: this.pair.workspace_id,
        task_id: t?.id,
        reply_to: reply?.id,
        from: p,
        to: q,
        type,
        body,
        created_at: now,
        expires_at: Math.min(now + (a.ttl ?? 1800) * 1000, t?.deadline ?? Infinity),
        state: 'pending',
        round: t?.round,
        task_state: t?.state,
        base_commit: t?.base_commit,
        target_commit: t?.target_commit,
        scope: t?.scope,
      }
      ok(Buffer.byteLength(JSON.stringify(m)) <= 14500, 'message too large')
      if (a.message_id) m.request = JSON.stringify(a)
      if (t) {
        t.last = id
        t.count++
        db.save('task', t)
      }
      return db.save('message', m, true)
    })
  }
  retryWaiting() {
    if (this.paused || this.running) return
    this.expire()
    for (const m of this.db.list('message')) {
      if (m.state !== 'waiting' || m.workspace_id !== this.pair.workspace_id) continue
      m.state = 'pending'
      this.db.save('message', m)
    }
  }
  async drain() {
    if (this.running || this.paused) return
    this.running = true
    try {
      for (;;) {
        this.expire()
        const m = this.db
          .list('message')
          .find((x) => x.state === 'pending' || x.state === 'waiting')
        if (!m || m.state === 'waiting' || this.paused) return
        const allowed = () => {
          const t = m.task_id && this.db.get(m.task_id, 'task')
          return (
            !this.paused &&
            m.expires_at > this.now() &&
            (!t || (t.last === m.id && t.deadline > this.now() && t.state !== 'CANCELLED'))
          )
        }
        if (m.workspace_id !== this.pair.workspace_id || !allowed()) {
          m.state = 'expired'
          this.db.save('message', m)
          continue
        }
        m.attempted_at = this.now()
        this.db.save('message', m)
        let result
        try {
          result = await this.send(m, allowed)
        } catch {
          result = 'unknown'
        }
        const row = this.db.get(m.id, 'message')
        // 'offline' is returned only before any write. Never replay an uncertain send.
        if (result === 'offline' && row.state === 'pending') {
          row.state = 'waiting'
          delete row.attempted_at
          this.db.save('message', row)
          return
        }
        row.native_status = result
        row.finished_at = this.now()
        if (row.state === 'pending') row.state = result
        this.db.save('message', row)
      }
    } finally {
      this.running = false
    }
  }
}
