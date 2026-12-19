import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { resolve, sep } from 'node:path'
export function requireThat(ok, reason = 'invalid transition') {
  if (!ok) throw Error(reason)
}
export function git(...args) {
  return execFileSync('/usr/bin/git', args, {
    encoding: 'utf8',
    timeout: 3000,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
}
export function compare(base, target) {
  requireThat(base !== target, 'same commit')
  for (const h of [base, target])
    requireThat(git('cat-file', '-t', h) === 'commit', 'invalid commit')
  git('merge-base', '--is-ancestor', base, target)
  return git('rev-parse', base + '^{tree}') !== git('rev-parse', target + '^{tree}')
}
export function transition(t, p, a, review, compareCommits) {
  requireThat(t.round === a.round)
  if (review) {
    requireThat(
      p === t.reviewer &&
        ['REVIEW_REQUESTED', 'REVIEWING'].includes(t.state) &&
        a.target_commit === t.target_commit,
    )
    const ids = a.findings.map((f) => f.id)
    requireThat(new Set(ids).size === ids.length)
    for (const f of a.findings) {
      const path = resolve(f.file)
      requireThat(
        path.startsWith(process.cwd() + sep) && (!existsSync(path) || realpathSync(path) === path),
        'outside repo',
      )
    }
    t.reviews.push(a)
    const signatures = a.findings.map((f) => [f.file, f.line, f.description].join(':'))
    const repeated = signatures.some((s) => t.resolved.includes(s))
    t.findings = a.findings
    if (a.verdict === 'pass') {
      requireThat(!ids.length)
      const onlyNotes = a.limitations.every((item) => item.kind === 'info')
      t.state = a.tests.length && onlyNotes ? 'USER_ACCEPTANCE' : 'HUMAN_REQUIRED'
    } else if (a.verdict === 'changes_requested') {
      requireThat(ids.length)
      t.state = repeated || t.round >= t.max_rounds ? 'HUMAN_REQUIRED' : 'CHANGES_REQUESTED'
    } else t.state = 'HUMAN_REQUIRED'
  } else {
    requireThat(p === t.developer && ['CHANGES_REQUESTED', 'FIXING'].includes(t.state))
    const addressed = new Map(a.addressed_findings.map((f) => [f.id, f]))
    requireThat(
      addressed.size === a.addressed_findings.length &&
        addressed.size === t.findings.length &&
        t.findings.every((f) => addressed.has(f.id)),
    )
    t.revisions.push(a)
    if (a.addressed_findings.some((f) => f.status !== 'fixed')) {
      t.state = 'HUMAN_REQUIRED'
      return
    }
    const changed = compareCommits(t.target_commit, a.new_commit)
    t.stale = changed ? 0 : t.stale + 1
    if (t.stale >= 2 || t.round >= t.max_rounds) {
      t.state = 'HUMAN_REQUIRED'
      return
    }
    t.resolved.push(...t.findings.map((f) => [f.file, f.line, f.description].join(':')))
    t.round++
    t.target_commit = a.new_commit
    t.state = 'REVIEW_REQUESTED'
  }
}
