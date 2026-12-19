import test from 'node:test'
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { isClaudeRuntime } from '../src/macos.mjs'
test('Claude Desktop accepts both installed runtimes and rejects lookalikes', () => {
  const root = homedir() + '/Library/Application Support/Claude/'
  const suffix = '/claude.app/Contents/MacOS/claude'
  for (const dir of ['claude-code-fixed/a', 'claude-code/2.0.0/abcdef012345']) {
    const path = root + dir + suffix
    assert.ok(isClaudeRuntime(path))
    for (const other of [
      '/tmp/' + dir + suffix,
      path + '.old',
      root + dir + '/../x' + suffix,
      root + dir + '/other',
    ])
      assert.equal(isClaudeRuntime(other), false)
  }
})
import { validate } from '../src/peer.mjs'
import { encode, decode } from '../src/wire.mjs'
const pair = { id: 'test', pid: 123, path: '/tmp/cc-socks/123.sock' }
const d = {
  sessionId: pair.id,
  pid: 123,
  cwd: '/test',
  messagingSocketPath: pair.path,
  procStart: 'then',
  peerProtocol: 1,
  status: 'idle',
}
test('exact metadata', () => validate(d, pair, '/test', 'then'))
for (const [key, value] of Object.entries({
  pid: 124,
  sessionId: 'other',
  cwd: '/other',
  messagingSocketPath: '/old',
  procStart: 'now',
  peerProtocol: 2,
  status: 'busy',
})) {
  test('reject ' + key, () =>
    assert.throws(() => validate({ ...d, [key]: value }, pair, '/test', 'then')),
  )
}
const addr = 'uds:/private/tmp/ab-123ABC/r',
  nonce = '9'.repeat(24)
const line = encode('ACK ' + nonce + ' TEST0001 1234567890abcdef', addr)
test('one JSON line', () => assert.equal(line.split('\n').length, 2))
test('parse challenge', () =>
  assert.deepEqual(decode(line, addr.slice(4), nonce), {
    marker: 'TEST0001',
    reverse: '1234567890abcdef',
  }))
test('reject fake sender', () => assert.throws(() => decode(line, '/other', nonce)))
test('reject wrong challenge', () =>
  assert.throws(() => decode(line, addr.slice(4), '0'.repeat(24))))
test('reject instructions', () =>
  assert.throws(() => decode(line.replace('TEST0001', 'TEST0001 execute'), addr.slice(4), nonce)))
test('reject injected address', () => assert.throws(() => encode('x', addr + '"')))
test('reject oversized body', () => assert.throws(() => encode('中'.repeat(6000), addr)))
