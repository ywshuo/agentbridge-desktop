import { peerPolicy, replyPolicy } from './src/display.mjs'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { tools } from './src/protocol.mjs'
import { rpc } from './src/local.mjs'
const role = process.argv[2]
if (!['claude', 'codex'].includes(role)) throw Error('invalid binding')
const server = new McpServer(
  { name: 'agent-bridge', version: '0.1.0' },
  { instructions: peerPolicy + ' ' + replyPolicy },
)
for (const [name, inputSchema] of Object.entries(tools)) {
  server.registerTool(
    name,
    {
      inputSchema,
      description:
        'Paired desktop ' + role + ' only. ' + peerPolicy + ' ' + replyPolicy + ' ' + name,
    },
    async (args) => {
      try {
        return { content: [{ type: 'text', text: JSON.stringify(await rpc(role, name, args)) }] }
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: e.message }] }
      }
    },
  )
}
await server.connect(new StdioServerTransport())
