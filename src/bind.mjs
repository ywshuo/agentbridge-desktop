import fs from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { executable } from './macos.mjs'
import { z } from 'zod'
import { catalog, live, pick, openDesktop, endpoint } from './sessions.mjs'
import { check } from './peer.mjs'
import { verify, findCodex } from './native.mjs'
import { root, store, socket, config, initStore, pairing, savePair } from './workspace.mjs'
import { requireThat as ok } from './review.mjs'
import { final } from './protocol.mjs'
import { setTimeout as delay } from 'node:timers/promises'

export function journalPath(pair) {
  return (
    store +
    (pair.separateJournal
      ? '/messages-' + z.uuid().parse(pair.workspace_id) + '.sqlite'
      : '/messages.sqlite')
  )
}
function ensureIdle(p) {
  const file = journalPath(p)
  if (!fs.existsSync(file)) return
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    for (const { kind, data } of db.prepare('SELECT kind,data FROM log').iterate()) {
      const { state } = JSON.parse(data)
      ok(
        kind === 'task' ? final.has(state) : !['waiting', 'pending'].includes(state),
        'finish or cancel active work before switching',
      )
    }
  } finally {
    db.close()
  }
}
export async function desktop(action, selector) {
  const before = catalog(root)
  const current = action === 'restore' ? pick(before, selector) : null
  if (current?.pid) {
    check(endpoint(current), true)
    return { state: 'already open', id: current.id, name: current.name }
  }
  if (!current)
    ok(
      !before.some((x) => x.name.normalize('NFC') === selector.trim().normalize('NFC')),
      'name already exists',
    )
  openDesktop(root, action, current?.id ?? selector)
  for (let n = 0; n < 30; n++) {
    await delay(500)
    const rows = live(root).filter((r) =>
      current
        ? r.id === current.id
        : !before.some((x) => x.id === r.id) &&
          r.name.normalize('NFC') === selector.trim().normalize('NFC'),
    )
    if (rows.length === 1) {
      try {
        check(endpoint(rows[0]), true)
      } catch {
        continue
      }
      return { state: 'open', id: rows[0].id, name: rows[0].name }
    }
  }
  return {
    state: 'not verified',
    hint: 'Check Claude Desktop, finish opening or unarchiving the session and run sessions. No pairing changed.',
  }
}
export function bind(selector, thread) {
  initStore()
  const lock = new DatabaseSync(store + '/service.lock.sqlite')
  try {
    try {
      lock.exec('BEGIN EXCLUSIVE')
    } catch {
      throw Error('stop this project service before changing its pairing')
    }
    if (fs.existsSync(socket)) {
      try {
        execFileSync('/usr/sbin/lsof', ['-t', socket], { stdio: 'ignore' })
        throw Error('stop legacy service before binding')
      } catch (e) {
        if (e.status !== 1) throw e
      }
    }
    const prev = fs.existsSync(config) ? pairing() : null
    const id = z.uuid().parse(thread ?? prev?.codex.id)
    const row = pick(catalog(root), selector)
    ok(row.pid, 'use restore first')
    const same = prev?.codex.id === id && prev.claude.id === row.id
    if (prev && !same) ensureIdle(prev)
    const key = () => randomBytes(32).toString('hex')
    const pair = same
      ? prev
      : {
          cwd: root,
          workspace_id: randomUUID(),
          separateJournal: true,
          keys: { admin: key(), codex: key(), claude: key() },
          codex: {
            ...findCodex(id, root),
            agent_id: randomUUID(),
            name: 'codex-' + id.slice(0, 8),
          },
          claude: { id: row.id, agent_id: randomUUID() },
          command: executable('codex'),
        }
    pair.persistent = true
    pair.enabled = true
    delete pair.expires
    pair.codex.name ??= 'codex-' + id.slice(0, 8)
    verify(pair)
    savePair(pair)
    return {
      workspace_id: pair.workspace_id,
      project: root,
      codex: id,
      claude: row.id,
      name: row.name,
      persistent: true,
    }
  } finally {
    lock.close()
  }
}
