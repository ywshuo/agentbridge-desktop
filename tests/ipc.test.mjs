import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { once } from 'node:events'
import fs from 'node:fs'
import { post } from '../src/native.mjs'
import { encode } from '../src/wire.mjs'
import { privatePath } from '../src/local.mjs'
import { client } from '../invoke.mjs'
test('both SDK clients expose same 11 schemas without starting an agent', async () => {
  const cs = await Promise.all(['codex', 'claude'].map(client))
  try {
    const [a, b] = await Promise.all(cs.map((c) => c.listTools()))
    assert.equal(a.tools.length, 11)
    const shape = (t) => [t.name, t.inputSchema]
    assert.deepEqual(a.tools.map(shape), b.tools.map(shape))
  } finally {
    await Promise.all(cs.map((c) => c.close()))
  }
})
test('private directory and no symlink', () => {
  const dir = fs.mkdtempSync('/private/tmp/abtest-')
  try {
    fs.symlinkSync(dir, dir + '/link')
    assert.throws(() => privatePath(dir + '/link', 'isDirectory'))
    fs.chmodSync(dir, 0o755)
    assert.throws(() => privatePath(dir, 'isDirectory'))
  } finally {
    fs.unlinkSync(dir + '/link')
    fs.rmdirSync(dir)
  }
})
test('fake Claude UDS write without ACK, disconnect, cancel', async () => {
  const dir = fs.mkdtempSync('/private/tmp/abtest-'),
    path = dir + '/s'
  let bytes = ''
  const server = createServer((s) => {
    s.on('data', (b) => (bytes += b))
    s.on('end', () => s.end())
  })
  try {
    server.listen(path)
    await once(server, 'listening')
    const frame = encode('hello', 'uds:/private/tmp/ab-abc/r')
    assert.equal(await post(path, frame, () => true), 'submitted')
    assert.equal(await post(path, frame, () => false), 'expired')
    await new Promise((resolve) => server.close(resolve))
    assert.equal(bytes, frame)
    assert.equal(await post(path, frame, () => true), 'failed')
  } finally {
    if (server.listening) server.close()
    fs.rmdirSync(dir)
  }
})
