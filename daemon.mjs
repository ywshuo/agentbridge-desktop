import { grant, epoch } from './src/trust.mjs'
import fs from 'node:fs'
import { createServer, createConnection } from 'node:net'
import { once } from 'node:events'
import { journalPath } from './src/bind.mjs'
import { DatabaseSync } from 'node:sqlite'
import { Journal } from './src/journal.mjs'
import { Router } from './src/router.mjs'
import { native, verify } from './src/native.mjs'
import { pairing, dir, socket, root, privatePath, store, savePair } from './src/local.mjs'
import { requireThat as ok } from './src/review.mjs'
process.umask(0o077)
process.chdir(root)
// Acquire a process lifetime lock before touching stale socket paths.
const lock = new DatabaseSync(store + '/service.lock.sqlite')
lock.exec('BEGIN EXCLUSIVE')
const pair = pairing()
function setEnabled(enabled) {
  if (pair.persistent) {
    const current = pairing()
    ok(current.workspace_id === pair.workspace_id, 'changed pairing')
    savePair({ ...current, enabled })
    pair.enabled = enabled
  }
}
let verificationError
function refresh() {
  try {
    verify(pair)
    verificationError = undefined
    return true
  } catch (e) {
    verificationError =
      e.message === 'unsupported Claude Desktop runtime path'
        ? e.message
        : (pair.codex.verified ? 'Claude' : 'Codex') + ' endpoint not verified'
    return false
  }
}
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 })
privatePath(dir, 'isDirectory')
async function bind(server, path) {
  if (fs.existsSync(path)) {
    privatePath(path, 'isSocket')
    const c = createConnection(path)
    try {
      await once(c, 'connect')
      c.destroy()
      throw Error('already running')
    } catch (e) {
      if (e.code !== 'ECONNREFUSED') throw e
      fs.unlinkSync(path)
    }
  }
  server.listen(path)
  await once(server, 'listening')
  fs.chmodSync(path, 0o600)
}
let router,
  db,
  stopping = false
function admin(name, args) {
  router.expire()
  switch (name) {
    case 'trust': {
      ok(['on', 'off', 'status'].includes(args.mode))
      if (args.mode !== 'status') {
        const current = pairing()
        ok(
          current.workspace_id === pair.workspace_id &&
            current.codex.id === pair.codex.id &&
            current.claude.id === pair.claude.id,
          'changed pairing',
        )
        if (args.mode === 'on') {
          ok(refresh(), 'verify both desktops before enabling trust')
          if (!epoch(current)) current.trust = grant(current)
        } else delete current.trust
        savePair(current)
        pair.trust = current.trust
      }
      return {
        trusted: !!epoch(pair),
        workspace: pair.workspace_id,
        codex: pair.codex.id,
        claude: pair.claude.id,
      }
    }
    case 'resume': {
      const ready = refresh()
      ok(ready || pair.persistent, 'verification failed')
      setEnabled(true)
      router.paused = false
      if (ready) router.retryWaiting()
      return ready ? 'running' : 'waiting for paired sessions'
    }
    case 'pause':
      setEnabled(false)
      router.paused = true
      return 'paused'
    case 'stop':
      ok(!router.running, 'delivery in progress')
      setEnabled(false)
      router.paused = true
      stopping = true
      return 'stopping'
    case 'status':
      return {
        project: root,
        persistent: !!pair.persistent,
        verificationError,
        paused: router.paused,
        active: !!router.running,
        agents: router.members(),
        tasks: db
          .list('task')
          .map((t) => ({ id: t.id, state: t.state, round: t.round, count: t.count })),
        messages: db
          .list('message')
          .map((m) => ({
            id: m.id,
            type: m.type,
            state: m.state,
            native: m.native_status,
            ms: m.finished_at - m.attempted_at,
          })),
      }
    case 'accept': {
      const t = db.get(args.task_id, 'task')
      ok(t.state === 'USER_ACCEPTANCE')
      t.state = 'DONE'
      return db.save('task', t)
    }
    default:
      throw Error('unsupported')
  }
}
const server = createServer((s) => {
  let buf = '',
    used = false
  s.setEncoding('utf8')
  s.setTimeout(5000, () => s.destroy())
  s.on('error', () => {})
  s.on('data', (chunk) => {
    if (used) return
    buf += chunk
    if (buf.length > 40000) return s.destroy()
    if (!buf.includes('\n')) return
    used = true
    try {
      const { role, key, name, args } = JSON.parse(buf)
      ok(
        !stopping &&
          router &&
          ['admin', 'codex', 'claude'].includes(role) &&
          key &&
          key === pair.keys[role],
        'unauthorized',
      )
      if (
        ['list_agents', 'get_agent_status', 'status'].includes(name) &&
        Date.now() - lastCheck > 5000
      ) {
        refresh()
        lastCheck = Date.now()
      }
      const result = role === 'admin' ? admin(name, args) : router.call(role, name, args)
      s.end(JSON.stringify({ result }))
      if (stopping) {
        server.close()
        inbox.close()
        clearInterval(timer)
        clearInterval(reconnect)
      } else
        setImmediate(() =>
          router.drain().catch(() => {
            router.paused = true
          }),
        )
    } catch (e) {
      s.end(
        JSON.stringify({
          error: e.name === 'ZodError' ? 'invalid schema' : e.message.slice(0, 120),
        }),
      )
    }
  })
})
// Native replies cannot authorize actions. Only authenticated MCP / IPC submissions change tasks.
const inbox = createServer((s) => {
  s.on('error', () => {})
  s.destroy()
})
pair.returnPath = dir + '/r'
await bind(server, socket)
await bind(inbox, pair.returnPath)
const file = journalPath(pair)
for (const ext of ['', '-wal', '-shm'])
  if (fs.existsSync(file + ext)) privatePath(file + ext, 'isFile')
db = new Journal(file)
router = new Router(db, pair, native(pair))
let lastCheck = 0
if (pair.persistent && pair.enabled) router.paused = false
function tick() {
  if (router.paused || router.running || !pair.persistent) return
  const waiting = db.list('message').some((m) => m.state === 'waiting')
  if (!waiting && Date.now() - lastCheck < 30000) return
  if (refresh()) {
    router.retryWaiting()
    router.drain().catch(() => {
      router.paused = true
    })
  }
  lastCheck = Date.now()
}
const reconnect = setInterval(tick, 10000)
const timer = setInterval(() => {
  router.expire()
  db.prune(Date.now())
}, 30000)
process.on('exit', () => db.close())
console.log(router.paused ? 'AgentBridge paused' : 'AgentBridge running')
