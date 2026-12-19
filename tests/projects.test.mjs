import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { install, paths } from '../src/workspace.mjs'

// Two real IPC endpoints, but no desktop peers. Never touch an installed pairing.
test(
  'independent daemon lifecycle, offline recovery and explicit stop',
  { timeout: 30000 },
  async (t) => {
    const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'ab-projects-')))
    const cleanup = []
    t.after(async () => {
      await Promise.all(cleanup.map((fn) => fn()))
      fs.rmSync(base, { recursive: true, force: true })
    })
    fs.cpSync(join(install, 'src'), join(base, 'src'), { recursive: true })
    fs.symlinkSync(join(install, 'node_modules'), join(base, 'node_modules'))
    for (const f of ['cli.mjs', 'daemon.mjs', 'configure.mjs'])
      fs.copyFileSync(join(install, f), join(base, f))
    const run = async (root, ...args) => {
      const c = spawn(process.execPath, [join(base, 'cli.mjs'), ...args, '--project', root], {
        cwd: base,
      })
      let out = '',
        err = ''
      c.stdout.on('data', (b) => {
        out += b
      })
      c.stderr.on('data', (b) => {
        err += b
      })
      const [code] = await once(c, 'close')
      if (code) throw Error(err)
      return JSON.parse(out)
    }
    async function fixture(name) {
      const root = join(base, name)
      fs.mkdirSync(root)
      const { dir, socket, store } = paths(root)
      const local = join(base, '.local', store.split('/').at(-1))
      fs.mkdirSync(local, { recursive: true, mode: 0o700 })
      const agent = () => ({ id: randomUUID(), agent_id: randomUUID(), name })
      const p = {
        cwd: root,
        persistent: true,
        enabled: true,
        separateJournal: true,
        workspace_id: randomUUID(),
        codex: agent(),
        claude: agent(),
        keys: { admin: randomUUID(), claude: randomUUID(), codex: randomUUID() },
      }
      fs.writeFileSync(join(local, 'pair.json'), JSON.stringify(p), { mode: 0o600 })
      cleanup.push(async () => {
        if (fs.existsSync(socket)) await run(root, 'stop').catch(() => {})
        for (let i = 0; i < 40 && fs.existsSync(socket); i++) await delay(50)
        if (fs.existsSync(dir)) fs.rmdirSync(dir)
      })
      return { root, socket, p }
    }
    const [a, b] = await Promise.all([fixture('a'), fixture('b')])
    const configure = (action) => {
      const c = spawn(
        process.execPath,
        [join(base, 'configure.mjs'), action, '--project', b.root],
        { cwd: base },
      )
      return once(c, 'close').then(([code]) => assert.equal(code, 0))
    }
    await configure('install')
    const config = JSON.parse(fs.readFileSync(join(b.root, '.mcp.json')))
    assert.deepEqual(config.mcpServers['agent-bridge'].args, [
      join(base, 'mcp.mjs'),
      'claude',
      '--project',
      b.root,
    ])
    assert.ok(!fs.existsSync(join(a.root, '.mcp.json')))
    await configure('restore')
    assert.ok(!fs.existsSync(join(b.root, '.mcp.json')))
    const [left, right] = await Promise.all([run(a.root, 'list'), run(b.root, 'list')])
    assert.equal(left[1].workspace_id, a.p.workspace_id)
    assert.equal(right[1].workspace_id, b.p.workspace_id)
    const body = JSON.stringify({ to: a.p.claude.agent_id, type: 'message', body: 'offline test' })
    await assert.rejects(run(b.root, 'codex', 'send_message', body), /unpaired target/)
    const row = await run(a.root, 'codex', 'send_message', body)
    const status = async () =>
      run(a.root, 'codex', 'get_delivery_status', JSON.stringify({ message_id: row.id }))
    assert.equal((await status()).state, 'waiting')
    assert.equal((await run(b.root, 'status')).messages.length, 0)
    assert.equal(await run(a.root, 'stop'), 'stopping')
    for (let i = 0; i < 40 && fs.existsSync(a.socket); i++) await delay(50)
    await assert.rejects(run(a.root, 'list'), /ENOENT|ECONNREFUSED/)
    assert.equal(await run(a.root, 'connect'), 'waiting for paired sessions')
    assert.equal((await status()).state, 'waiting')
    assert.equal((await run(b.root, 'status')).paused, false)
  },
)
