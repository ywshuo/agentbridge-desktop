import { createConnection } from 'node:net'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { install, root, dir, socket, pairing, privatePath } from './workspace.mjs'
export * from './workspace.mjs'

function request(p, role, name, args) {
  privatePath(dir, 'isDirectory')
  privatePath(socket, 'isSocket')
  return new Promise((resolve, reject) => {
    const s = createConnection(socket)
    let buf = ''
    s.setEncoding('utf8')
    s.setTimeout(20000, () => s.destroy(Error('timeout')))
    s.on('error', reject)
    s.on('connect', () => s.write(JSON.stringify({ role, key: p.keys[role], name, args }) + '\n'))
    s.on('data', (b) => {
      buf += b
      if (buf.length > 3000000) s.destroy(Error('oversize'))
    })
    s.on('end', () => {
      try {
        const r = JSON.parse(buf)
        if (r.error) throw Error(r.error)
        resolve(r.result)
      } catch (e) {
        reject(e)
      }
    })
  })
}
const offline = (e) => ['ENOENT', 'ECONNREFUSED'].includes(e.code)
export async function rpc(role, name, args = {}) {
  const p = pairing()
  try {
    return await request(p, role, name, args)
  } catch (e) {
    // No bytes can have reached a daemon on either of these connection errors.
    if (
      !offline(e) ||
      !p.persistent ||
      (!p.enabled && !(role === 'admin' && name === 'resume')) ||
      name === 'stop'
    )
      throw e
  }
  const child = spawn(process.execPath, [install + '/daemon.mjs', '--project', root], {
    cwd: install,
    detached: true,
    stdio: 'ignore',
  })
  let failure
  child.on('error', (e) => {
    failure = e
  })
  child.unref()
  for (let i = 0; i < 80; i++) {
    await delay(100)
    if (failure) throw failure
    try {
      return await request(p, role, name, args)
    } catch (e) {
      if (!offline(e)) throw e
    }
  }
  throw Error('service unavailable; run cli.mjs start in foreground to diagnose')
}
