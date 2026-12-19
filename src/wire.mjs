// Experimental Claude peer v1, based on vstratful/agent-bridge-mcp (MIT, see docs/UPSTREAM_LICENSE.txt).
import { randomUUID } from 'node:crypto'
export function encode(body, address, sender = 'AgentBridge') {
  if (!/^[\p{L}\p{M}\p{N} ._·-]{1,100}$/u.test(sender)) throw Error('unsafe sender')
  if (!/^uds:\/private\/tmp\/ab-[a-zA-Z0-9]+\/r$/.test(address) || Buffer.byteLength(body) > 16384)
    throw Error('unsafe frame')
  const content =
    '<cross-session-message from="' +
    address +
    '" from-name="' +
    sender +
    '">\n' +
    body +
    '\n</cross-session-message>'
  return (
    JSON.stringify({
      msgV: 1,
      msg_id: randomUUID(),
      type: 'user',
      priority: 'next',
      from: address,
      message: { role: 'user', content },
    }) + '\n'
  )
}
export function decode(line, path, nonce) {
  if (Buffer.byteLength(line) > 4096) throw Error('oversize')
  const f = JSON.parse(line)
  if (
    f.msgV !== 1 ||
    f.type !== 'user' ||
    f.from !== 'uds:' + path ||
    f.message?.role !== 'user' ||
    typeof f.message.content !== 'string'
  )
    throw Error('bad peer')
  const m = f.message.content
    .trim()
    .match(
      /^<cross-session-message [^>]*>\s*ACK ([a-f0-9]{24}) ([A-Z0-9]{8}) ([a-fA-F0-9]{16})\s*<\/cross-session-message>$/,
    )
  if (!m || m[1] !== nonce) throw Error('bad challenge')
  return { marker: m[2], reverse: m[3] }
}
