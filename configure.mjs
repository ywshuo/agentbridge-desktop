import fs from 'node:fs'
import { root, install, store, initStore, privatePath } from './src/local.mjs'
import { requireThat as ok } from './src/review.mjs'
process.chdir(root)
process.umask(0o077)
initStore()
const files = ['.codex/config.toml', '.mcp.json'],
  backup = store + '/config-backup.json'
const spec = (role) => ({
  command: process.execPath,
  args: [install + '/mcp.mjs', role, '--project', root],
})
if (fs.existsSync('.codex')) ok(fs.realpathSync('.codex') === root + '/.codex')
function read(file) {
  try {
    ok(fs.lstatSync(file).isFile() && fs.realpathSync(file) === root + '/' + file)
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    if (e.code === 'ENOENT') return null
    throw e
  }
}
const action = process.argv[2] === '--project' ? process.argv[4] : process.argv[2]
if (action === 'install') {
  const before = files.map(read)
  const c = spec('codex'),
    claude = JSON.parse(before[1] ?? '{}')
  claude.mcpServers ??= {}
  ok(
    !Object.hasOwn(claude.mcpServers, 'agent-bridge') && !before[0]?.includes('agent-bridge'),
    'existing entry',
  )
  claude.mcpServers['agent-bridge'] = spec('claude')
  const after = [
    (before[0] ?? '') +
      '\n[mcp_servers.agent-bridge]\ncommand = ' +
      JSON.stringify(c.command) +
      '\nargs = ' +
      JSON.stringify(c.args) +
      '\n',
    JSON.stringify(claude, null, 2) + '\n',
  ]
  fs.writeFileSync(backup, JSON.stringify({ before, after }), { flag: 'wx' })
  fs.mkdirSync('.codex', { recursive: true })
  files.forEach((f, i) => fs.writeFileSync(f, after[i]))
} else if (action === 'restore') {
  privatePath(backup, 'isFile')
  const { before, after } = JSON.parse(fs.readFileSync(backup))
  ok(
    files.every((f, i) => read(f) === after[i]),
    'config changed, manual merge needed',
  )
  files.forEach((f, i) => (before[i] === null ? fs.unlinkSync(f) : fs.writeFileSync(f, before[i])))
  fs.renameSync(backup, backup + '.' + Date.now())
} else throw Error('install or restore')
