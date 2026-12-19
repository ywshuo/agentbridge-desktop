import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join, isAbsolute } from 'node:path'
import { requireThat as ok } from './review.mjs'
export const install = fileURLToPath(new URL('../', import.meta.url)).slice(0, -1)
export function paths(project) {
  ok(isAbsolute(project), 'project path must be absolute')
  const root = fs.realpathSync(project)
  ok(fs.statSync(root).isDirectory(), 'expected a project directory')
  const id = createHash('sha256').update(root).digest('hex').slice(0, 24)
  const base = install + '/.local'
  const store = root === install ? base : join(base, id)
  const dir = '/private/tmp/ab-' + process.getuid() + 'p' + id
  return { root, dir, store, socket: dir + '/ipc', config: store + '/pair.json' }
}
const index = process.argv.indexOf('--project', 2)
export const { root, dir, store, socket, config } = paths(
  index < 0 ? install : process.argv[index + 1],
)
export function privatePath(path, type) {
  const st = fs.lstatSync(path)
  ok(
    st.uid === process.getuid() &&
      !(st.mode & 0o077) &&
      st[type]() &&
      fs.realpathSync(path) === path,
    'unsafe path',
  )
}
export function initStore() {
  for (const path of new Set([install + '/.local', store])) {
    if (!fs.existsSync(path)) fs.mkdirSync(path, { mode: 0o700 })
    privatePath(path, 'isDirectory')
  }
}
export function pairing() {
  privatePath(store, 'isDirectory')
  privatePath(config, 'isFile')
  const p = JSON.parse(fs.readFileSync(config))
  ok(p.cwd === root, 'wrong workspace')
  return p
}
export function savePair(pair) {
  initStore()
  ok(pair.cwd === root, 'wrong workspace')
  if (fs.existsSync(config)) privatePath(config, 'isFile')
  const tmp = config + '.' + randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(pair), { flag: 'wx', mode: 0o600 })
  fs.renameSync(tmp, config)
}
