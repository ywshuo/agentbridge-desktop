import { bind, desktop } from './src/bind.mjs'
import { catalog } from './src/sessions.mjs'
import { rpc, root, pairing, install } from './src/local.mjs'
import { verify } from './src/native.mjs'
import { requireThat as ok } from './src/review.mjs'
process.chdir(root)
process.umask(0o077)
const argv = process.argv.slice(2)
if (argv.includes('--project')) argv.splice(argv.indexOf('--project'), 2)
const [action, name, input] = argv
const print = (x) => console.log(JSON.stringify(x, null, 2))
if (action === 'start') await import('./daemon.mjs')
else if (action === 'trust') print(await rpc('admin', 'trust', { mode: name ?? 'status' }))
else if (action === 'sessions')
  print(catalog(root).map(({ id, name, status }) => ({ id, name, status })))
else if (['new', 'restore'].includes(action)) print(await desktop(action, name))
else if (action === 'bind') print(bind(name, input))
else if (action === 'connect') {
  const p = pairing()
  if (name)
    ok(
      p.claude.id === name || p.claude.name === name,
      'different pairing; stop then bind explicitly',
    )
  print(await rpc('admin', 'resume'))
} else if (action === 'mcp-config')
  print(
    Object.fromEntries(
      ['codex', 'claude'].map((role) => [
        role,
        { command: process.execPath, args: [install + '/mcp.mjs', role, '--project', root] },
      ]),
    ),
  )
else if (action === 'doctor') {
  try {
    const pair = pairing()
    verify(pair)
    print({
      metadata: 'PASS',
      codex: pair.codex.status,
      claude: pair.claude.status,
      delivery: 'UNTESTED',
    })
  } catch {
    print({ metadata: 'FAIL', delivery: 'UNTESTED' })
    process.exitCode = 1
  }
} else if (action === 'list') print(await rpc('codex', 'list_agents'))
else if (['codex', 'claude'].includes(action))
  print(await rpc(action, name, JSON.parse(input ?? '{}')))
else if (action === 'task')
  print(
    name === 'list'
      ? (await rpc('admin', 'status')).tasks
      : await rpc('codex', name === 'cancel' ? 'cancel_task' : 'get_task_status', {
          task_id: input,
        }),
  )
else if (['pause', 'resume', 'stop', 'status', 'accept'].includes(action))
  print(await rpc('admin', action, { task_id: name }))
else
  throw Error(
    'usage: node cli.mjs trust on/off/status|sessions|new NAME|restore NAME_OR_ID|bind NAME_OR_ID [CODEX_UUID]|connect|mcp-config|doctor|start|resume|list|status|pause|stop|task list|task show ID|task cancel ID|codex|claude TOOL JSON',
  )
