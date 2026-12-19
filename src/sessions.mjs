import { executable } from './macos.mjs'
import fs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { z } from 'zod'
import { requireThat as ok } from './review.mjs'

const home = homedir()
const uuid = z.uuid()
const title = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^-\x00-\x1f\x7f][^\x00-\x1f\x7f]*$/)
const normalize = (s) => s.normalize('NFC').trim()
const ownedFile = (file) => {
  const s = fs.lstatSync(file)
  return (
    s.isFile() && s.uid === process.getuid() && !(s.mode & 0o022) && fs.realpathSync(file) === file
  )
}
function files(dir) {
  try {
    return fs.readdirSync(dir)
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}
// Discovery produces candidates only. verify() checks the OS identity before use.
export function live(cwd, dir = join(home, '.claude/sessions')) {
  const out = []
  for (const file of files(dir)) {
    if (!/^[1-9]\d*\.json$/.test(file)) continue
    try {
      const path = join(dir, file)
      if (!ownedFile(path) || fs.statSync(path).size > 65536) continue
      const d = JSON.parse(fs.readFileSync(path))
      if (
        d.cwd !== cwd ||
        d.entrypoint !== 'claude-desktop' ||
        file !== d.pid + '.json' ||
        !Number.isSafeInteger(d.pid)
      )
        continue
      if (d.messagingSocketPath !== '/tmp/cc-socks/' + d.pid + '.sock' || d.peerProtocol !== 1)
        continue
      out.push({
        id: uuid.parse(d.sessionId),
        name: typeof d.name === 'string' ? d.name : '',
        pid: d.pid,
        path: d.messagingSocketPath,
        status: d.status,
      })
    } catch {
      /* Ignore transient, malformed or inaccessible entries. */
    }
  }
  return out
}
export function pick(rows, selector) {
  const matches = rows.filter((r) =>
    uuid.safeParse(selector).success
      ? r.id === selector
      : normalize(r.name) === normalize(title.parse(selector)),
  )
  ok(matches.length > 0, 'session not found in project')
  ok(
    matches.length === 1,
    'ambiguous session name or duplicate process; specify a unique session ID',
  )
  return matches[0]
}
export function endpoint(row) {
  const socket = fs.lstatSync(row.path)
  ok(socket.isSocket(), 'not a socket')
  return { ...row, ino: socket.ino }
}
// Only inspect title records and project identity. Never return conversation text.
export function history(cwd, base = join(home, '.claude/projects')) {
  const dir = join(base, cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  const out = []
  for (const file of files(dir)) {
    if (!file.endsWith('.jsonl') || !uuid.safeParse(file.slice(0, -6)).success) continue
    const path = join(dir, file),
      id = file.slice(0, -6)
    try {
      if (!ownedFile(path)) continue
      const fd = fs.openSync(path, 'r')
      try {
        const size = fs.fstatSync(fd).size,
          block = 256 * 1024
        let valid = false,
          name = ''
        for (const pos of new Set([0, Math.max(0, size - block)])) {
          const buf = Buffer.alloc(block)
          for (const line of buf
            .toString('utf8', 0, fs.readSync(fd, buf, 0, block, pos))
            .split('\n')) {
            if (!line.includes('"customTitle"') && !line.includes('"cwd"')) continue
            try {
              const r = JSON.parse(line)
              if (r.sessionId !== id) continue
              if (r.cwd === cwd) valid = true
              if (r.type === 'custom-title' && typeof r.customTitle === 'string')
                name = r.customTitle
            } catch {
              /* partial record */
            }
          }
        }
        if (valid) out.push({ id, name, status: 'history' })
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      /* inaccessible history */
    }
  }
  return out
}
export function catalog(cwd) {
  const active = live(cwd)
  return [...active, ...history(cwd).filter((r) => !active.some((a) => a.id === r.id))]
}
export function desktopArgs(action, value) {
  if (action === 'restore') return ['--desktop', '--resume', uuid.parse(value)]
  ok(action === 'new')
  return ['--desktop', '--name', title.parse(value)]
}
export function openDesktop(cwd, action, value) {
  execFileSync(executable('claude'), desktopArgs(action, value), {
    cwd,
    timeout: 30000,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
}
