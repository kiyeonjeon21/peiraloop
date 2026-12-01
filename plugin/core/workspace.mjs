// Git isolation. The user's working tree is only ever read.
//
// Each run has three linked worktrees outside the repository:
//   agent    where the agent edits a copy of the current best commit
//   slot-a   one measurement checkout
//   slot-b   the other measurement checkout
// The incumbent stays built in one slot while candidates rotate through the other, so the
// incumbent is re-measured next to every candidate instead of trusting an old number.
// Every candidate becomes a commit under refs/peiraloop/<run>/, so nothing is lost.

import { existsSync, mkdirSync, rmSync, realpathSync, mkdtempSync, copyFileSync } from 'node:fs'
import { join, dirname, relative, isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { git, GIT_IDENTITY, sha256, matchesAny } from './util.mjs'
import { protectedPatterns } from './spec.mjs'

// The checkout the user is in. Its .peiraloop/ holds the spec and the evidence.
export function repoRoot(cwd) {
  const top = git(['rev-parse', '--show-toplevel'], cwd, { allowFail: true })
  return top ? realpathSync(top) : null
}

export function headCommit(root) {
  return git(['rev-parse', '--verify', 'HEAD^{commit}'], root, { allowFail: true })
}

export function treeOf(root, commit) {
  return git(['rev-parse', `${commit}^{tree}`], root)
}

export function dirtyPaths(root) {
  const out = git(['status', '--porcelain', '--untracked-files=all'], root, { trim: false })
  return out.split('\n').filter(Boolean).map(l => l.slice(3)).filter(p => !p.startsWith('.peiraloop/'))
}

// Untracked files that git does not ignore: work the user has not committed yet.
export function untrackedFiles(root) {
  return git(['ls-files', '--others', '--exclude-standard', '-z'], root, { trim: false }).split('\0').filter(Boolean)
}

// A commit of the working tree as it is, including uncommitted and untracked (not ignored)
// files, made through a temporary index. The branch, the real index and the files are not
// touched; the commit is only reachable by its hash until git garbage-collects it.
export function snapshotCommit(root) {
  const head = headCommit(root)
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'peiraloop-index-'))
  const index = join(dir, 'index')
  try {
    // Starting from the real index keeps its stat cache, so only changed files are re-hashed.
    const real = git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], root)
    if (existsSync(real)) copyFileSync(real, index)
    const env = { GIT_INDEX_FILE: index }
    if (head && !existsSync(real)) git(['read-tree', head], root, { env })
    git(['add', '-A'], root, { env })
    const tree = git(['write-tree'], root, { env })
    const commit = git([...GIT_IDENTITY, 'commit-tree', tree, ...(head ? ['-p', head] : []), '-m', 'peiraloop check snapshot'], root)
    const files = head ? git(['diff', '--name-only', '-z', head, commit], root, { trim: false }).split('\0').filter(Boolean) : trackedFiles(root, commit)
    return { commit, files }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function trackedFiles(root, commit) {
  return git(['ls-tree', '-r', '--name-only', '--full-tree', commit], root, { trim: false }).split('\n').filter(Boolean)
}

export function workRoot(root, runId) {
  const base = process.env.PEIRALOOP_WORKDIR || join(realpathSync(tmpdir()), 'peiraloop')
  const dir = join(base, sha256(root).slice(0, 12), runId)
  const rel = relative(root, dir)
  if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error(`work directory ${dir} must be outside the repository`)
  return dir
}

export function worktreePaths(root, runId) {
  const base = workRoot(root, runId)
  return { base, agent: join(base, 'agent'), a: join(base, 'slot-a'), b: join(base, 'slot-b') }
}

function isWorktree(dir) {
  return existsSync(join(dir, '.git')) && git(['rev-parse', '--is-inside-work-tree'], dir, { allowFail: true }) === 'true'
}

// Put a worktree at `commit` with no tracked or untracked changes. Ignored files (build
// output, dependencies) are kept, so incremental builds stay fast.
export function checkout(root, dir, commit) {
  if (!isWorktree(dir)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    git(['worktree', 'prune'], root, { allowFail: true })
    mkdirSync(dirname(dir), { recursive: true })
    git(['worktree', 'add', '--detach', '--force', dir, commit], root)
  } else {
    git(['checkout', '--detach', '--force', commit], dir)
  }
  git(['reset', '--hard', '--quiet', commit], dir)
  git(['clean', '-ffd', '--quiet'], dir)
  return realpathSync(dir)
}

export function removeWorktrees(root, runId) {
  const p = worktreePaths(root, runId)
  for (const dir of [p.agent, p.a, p.b]) {
    if (existsSync(dir)) git(['worktree', 'remove', '--force', dir], root, { allowFail: true })
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
  git(['worktree', 'prune'], root, { allowFail: true })
  try { rmSync(p.base, { recursive: true, force: true }) } catch {}
}

// Commit whatever the agent left in its worktree, on top of `parent`.
export function commitCandidate(dir, parent, message) {
  git(['add', '-A'], dir)
  const changed = git(['diff', '--cached', '--name-status', '--no-renames', '-z', parent], dir, { trim: false })
  const parts = changed.split('\0').filter(Boolean)
  const files = []
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ status: parts[i], path: parts[i + 1] })
  if (!files.length) return { empty: true, files }
  git([...GIT_IDENTITY, 'commit', '--quiet', '--no-verify', '--allow-empty-message', '-F', '-'], dir, { input: message })
  const commit = git(['rev-parse', 'HEAD'], dir)
  const tree = git(['rev-parse', 'HEAD^{tree}'], dir)
  const stat = git(['diff', '--shortstat', parent, commit], dir)
  return { empty: false, files, commit, tree, stat }
}

export function setRef(root, ref, commit) {
  git(['update-ref', ref, commit], root)
}

export function refName(runId, name) {
  return `refs/peiraloop/${runId}/${name}`
}

// Decide whether a candidate may be measured at all.
export function admit(spec, files, tree, seenTrees) {
  if (!files.length) return { ok: false, outcome: 'invalid', reason: 'no changes' }
  const prot = protectedPatterns(spec)
  const touched = files.filter(f => matchesAny(f.path, prot)).map(f => f.path)
  if (touched.length) return { ok: false, outcome: 'invalid', reason: `changed protected paths: ${touched.slice(0, 5).join(', ')}` }
  const outside = files.filter(f => !matchesAny(f.path, spec.scope)).map(f => f.path)
  if (outside.length) return { ok: false, outcome: 'invalid', reason: `changed paths outside scope: ${outside.slice(0, 5).join(', ')}` }
  if (seenTrees.has(tree)) return { ok: false, outcome: 'duplicate', reason: `identical to ${seenTrees.get(tree)}` }
  return { ok: true }
}

// The evaluator files a measured checkout contains must be exactly the pinned ones.
export function verifyProtected(dir, spec, pinned) {
  const out = git(['ls-tree', '-r', '--full-tree', 'HEAD'], dir, { trim: false })
  const patterns = protectedPatterns(spec)
  const now = new Map()
  for (const line of out.split('\n')) {
    const m = line.match(/^\d+ blob ([0-9a-f]+)\t(.+)$/)
    if (m && matchesAny(m[2], patterns)) now.set(m[2], m[1])
  }
  const want = new Map(pinned.map(f => [f.path, f.blob]))
  const diff = []
  for (const [p, b] of want) if (now.get(p) !== b) diff.push(p)
  for (const p of now.keys()) if (!want.has(p)) diff.push(p)
  const dirty = git(['status', '--porcelain', '--untracked-files=no'], dir)
  return { ok: !diff.length && !dirty, diff, dirty: Boolean(dirty) }
}
