import { codexDesktop as desktop } from './macos.mjs'
import { execFileSync, execFile } from 'node:child_process'
import { createConnection } from 'node:net'
import fs from 'node:fs'
import { live, endpoint, pick } from './sessions.mjs'
import { check } from './peer.mjs'
import { preview, desktopText } from './display.mjs'
import { encode } from './wire.mjs'
import { requireThat as ok } from './review.mjs'
const run = (cmd, ...args) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    timeout: 4000,
    maxBuffer: 8388608,
    env: { TZ: 'UTC', LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/sbin' },
  }).trim()
const ps = (pid, k) => run('/bin/ps', '-p', String(pid), '-o', k + '=')
export function codexLive(p, cwd = process.cwd()) {
  ok(Number.isSafeInteger(p.pid) && p.pid > 0)
  ok(ps(p.pid, 'uid') === String(process.getuid()) && ps(p.pid, 'lstart') === p.started)
  ok(ps(p.pid, 'comm') === desktop)
  const parent = ps(p.pid, 'ppid')
  ok(
    ps(parent, 'comm').startsWith('/Applications/ChatGPT.app/Contents/') &&
      ps(ps(parent, 'ppid'), 'comm') === '/Applications/ChatGPT.app/Contents/MacOS/ChatGPT',
  )
  const names = run('/usr/sbin/lsof', '-nP', '-p', String(p.pid), '-Fn').split('\n')
  const rollout = names.find((x) => x.startsWith('n/') && x.endsWith('-' + p.id + '.jsonl'))
  ok(rollout && names.some((x) => x.endsWith('/' + p.id + '.lock')), 'thread no longer loaded')
  const fd = fs.openSync(rollout.slice(1), 'r')
  try {
    const b = Buffer.alloc(1024 * 1024)
    const line = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)).split('\n', 1)[0]
    const { type, payload } = JSON.parse(line)
    ok(
      type === 'session_meta' && payload.id === p.id && payload.cwd === cwd,
      'thread belongs to another workspace',
    )
  } finally {
    fs.closeSync(fd)
  }
  return 'loaded'
}
export function findCodex(id, cwd) {
  const candidates = run('/bin/ps', '-U', String(process.getuid()), '-o', 'pid=,comm=').split('\n')
  const matches = []
  for (const row of candidates) {
    const m = row.trim().match(/^(\d+)\s+(.+)$/)
    if (!m || m[2] !== desktop) continue
    try {
      const pid = Number(m[1]),
        p = { id, pid, started: ps(pid, 'lstart') }
      codexLive(p, cwd)
      matches.push(p)
    } catch {
      /* another desktop thread or an exiting process */
    }
  }
  ok(matches.length === 1, 'open the exact Codex thread in this project')
  return matches[0]
}
export function verify(pair) {
  ok(
    pair.cwd === process.cwd() && (pair.persistent === true || Date.now() < pair.expires),
    'expired binding',
  )
  const { codex, claude } = pair
  for (const p of [codex, claude]) {
    p.verified = false
    p.status = 'offline'
  }
  try {
    codexLive(codex, pair.cwd)
  } catch (e) {
    if (!pair.persistent) throw e
    Object.assign(codex, findCodex(codex.id, pair.cwd))
  }
  Object.assign(codex, { status: 'loaded', verified: true, last_seen: Date.now() })
  const target = pair.persistent ? endpoint(pick(live(pair.cwd), claude.id)) : claude
  const status = check(target, true)
  Object.assign(claude, target, { verified: true, status, last_seen: Date.now() })
}
export function post(path, frame, allowed) {
  return new Promise((resolve) => {
    let submitted = false
    const s = createConnection(path)
    function finish(status) {
      s.destroy()
      resolve(status)
    }
    s.setTimeout(4000, () => finish(submitted ? 'unknown' : 'failed'))
    s.on('error', () => finish(submitted ? 'unknown' : 'failed'))
    s.on('close', () => resolve(submitted ? 'unknown' : 'failed'))
    s.on('connect', () => {
      if (!allowed()) return finish('expired')
      submitted = true
      s.write(frame, (e) => finish(e ? 'unknown' : 'submitted'))
    })
  })
}
export function native(pair) {
  return async (m, allowed) => {
    try {
      verify(pair)
    } catch {
      return pair.persistent ? 'offline' : 'failed'
    }
    const view = preview(m, pair)
    if (!allowed()) return 'expired'
    if (m.to === 'claude') {
      const frame = encode(view.quoted, 'uds:' + pair.returnPath, view.sender)
      if (Buffer.byteLength(frame) > 16384) return 'failed'
      return post(pair.claude.path, frame, allowed)
    }
    return new Promise((resolve) =>
      execFile(
        pair.command,
        ['queue', '--thread', pair.codex.id, '--message', desktopText(view)],
        { timeout: 15000, maxBuffer: 8192 },
        (e, out) => resolve(!e && out.includes(pair.codex.id) ? 'queued' : 'unknown'),
      ),
    )
  }
}
