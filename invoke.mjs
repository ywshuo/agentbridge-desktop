// One-shot MCP client for Desktop sessions without live project config reload.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { root, install } from './src/local.mjs'
export async function client(role) {
  const c = new Client({ name: 'agentbridge-probe', version: '0.1.0' })
  await c.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [install + '/mcp.mjs', role, '--project', root],
    }),
  )
  return c
}
if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('--project')) argv.splice(argv.indexOf('--project'), 2)
  const [role, tool, json] = argv
  const c = await client(role)
  try {
    if (!tool) console.log((await c.listTools()).tools.map((t) => t.name))
    else {
      const result = await c.callTool({ name: tool, arguments: JSON.parse(json ?? '{}') })
      console.log(result.content[0].text)
      if (result.isError) process.exitCode = 1
    }
  } finally {
    await c.close()
  }
}
