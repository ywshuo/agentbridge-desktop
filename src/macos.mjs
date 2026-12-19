import fs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { requireThat as ok } from './review.mjs'

export const codexDesktop =
  '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
export const claudeDesktop = '/Applications/Claude.app/Contents/MacOS/Claude'
export const claudeHelper = '/Applications/Claude.app/Contents/Helpers/disclaimer'
export function isClaudeRuntime(path) {
  const prefix = join(homedir(), 'Library/Application Support/Claude') + '/'
  if (!path.startsWith(prefix)) return false
  const relative = path.slice(prefix.length)
  return (
    /^claude-code-fixed\/[a-zA-Z0-9_-]+\/claude\.app\/Contents\/MacOS\/claude$/.test(relative) ||
    /^claude-code\/\d+\.\d+\.\d+\/[a-f0-9]{12}\/claude\.app\/Contents\/MacOS\/claude$/.test(
      relative,
    )
  )
}
export function executable(name) {
  ok(['codex', 'claude'].includes(name))
  const dirs = [
    join(homedir(), '.local/bin'),
    join(homedir(), '.npm-global/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ]
  for (const dir of dirs) {
    const path = join(dir, name)
    try {
      fs.accessSync(path, fs.constants.X_OK)
      if (fs.statSync(path).isFile()) return path
    } catch {
      /* try the next installation directory */
    }
  }
  throw Error('CLI not found in supported installation directories: ' + name)
}
