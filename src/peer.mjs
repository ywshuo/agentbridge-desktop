import { claudeDesktop, claudeHelper, isClaudeRuntime } from './macos.mjs'
import { execFileSync } from 'node:child_process'
import { lstatSync, realpathSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function validate(d, expected, cwd, started) {
  if (
    d.pid !== expected.pid ||
    d.sessionId !== expected.id ||
    d.cwd !== cwd ||
    d.messagingSocketPath !== expected.path ||
    d.peerProtocol !== 1 ||
    !started ||
    d.procStart !== started ||
    d.status !== 'idle'
  )
    throw Error('unverified or busy peer')
}
export function check(p, allowBusy = false) {
  if (!Number.isSafeInteger(p.pid) || p.pid < 1 || p.path !== '/tmp/cc-socks/' + p.pid + '.sock')
    throw Error('unsupported address')
  const file = join(homedir(), '.claude/sessions', p.pid + '.json')
  const owned = (path, type, mask) => {
    const s = lstatSync(path)
    if (!s[type]() || s.uid !== process.getuid() || s.mode & mask)
      throw Error('unsafe metadata or socket')
    return s
  }
  if (realpathSync(p.path) !== '/private' + p.path || realpathSync(file) !== file)
    throw Error('redirected path')
  owned('/tmp/cc-socks', 'isDirectory', 0o077)
  const socket = owned(p.path, 'isSocket', 0o077)
  if (socket.ino !== p.ino || owned(file, 'isFile', 0o022).size > 65536)
    throw Error('changed endpoint')
  const run = (cmd, args) =>
    execFileSync(cmd, args, {
      encoding: 'utf8',
      timeout: 3000,
      env: { TZ: 'UTC', LC_ALL: 'C', PATH: '/bin:/usr/bin:/usr/sbin' },
    }).trim()
  const ps = (pid, key) => run('/bin/ps', ['-p', String(pid), '-o', key + '='])
  const parent = ps(p.pid, 'ppid')
  if (!isClaudeRuntime(ps(p.pid, 'comm'))) throw Error('unsupported Claude Desktop runtime path')
  if (
    ps(p.pid, 'uid') !== String(process.getuid()) ||
    ps(parent, 'comm') !== claudeHelper ||
    ps(ps(parent, 'ppid'), 'comm') !== claudeDesktop ||
    !run('/usr/sbin/lsof', ['-a', '-p', String(p.pid), '-U', '-Fn'])
      .split('\n')
      .includes('n' + p.path)
  )
    throw Error('not Desktop')
  const d = JSON.parse(readFileSync(file, 'utf8'))
  const status = d.status
  if (allowBusy && ['busy', 'running', 'working'].includes(status)) d.status = 'idle'
  validate(d, p, process.cwd(), ps(p.pid, 'lstart'))
  if (lstatSync(p.path).ino !== socket.ino) throw Error('replaced')
  return status
}
