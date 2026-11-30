// Command adapter: any program can be the proposer. It runs in the agent worktree, edits files,
// and prints {"status": ..., "hypothesis": ..., "rationale": ...} as its last line of stdout.
// Used for tests, for non-agent baselines such as random search, and as the seam for other
// coding agents. It is NOT sandboxed by peiraloop: it runs with the user's own permissions.

import { runProcess, writeJSON } from '../util.mjs'
import { join } from 'node:path'

export async function propose({ spec, worktree, prompt, timeoutMs, runDir, trialId, context }) {
  const briefPath = join(runDir, 'logs', `${trialId}-brief.json`)
  writeJSON(briefPath, { prompt, ...context })
  const r = await runProcess(spec.agent.command, [], {
    cwd: worktree, shell: true, timeoutMs,
    env: { ...process.env, PEIRALOOP_BRIEF: briefPath, PEIRALOOP_TRIAL: trialId },
  })
  const base = { durationMs: Math.round(r.wallMs), costUsd: 0, costKnown: true, costKind: 'none', tokens: null }
  if (r.timedOut || r.exit !== 0) {
    return { ...base, ok: false, error: r.timedOut ? 'timed out' : `exited with ${r.exit ?? r.signal}`, log: (r.stderr || r.stdout).slice(-4000) }
  }
  const line = r.stdout.trim().split('\n').filter(Boolean).pop() || ''
  let so = null
  try { so = JSON.parse(line) } catch {}
  if (!so || !['changed', 'no_idea', 'impossible'].includes(so.status)) {
    return { ...base, ok: false, error: 'no proposal JSON on the last line of stdout', log: r.stdout.slice(-4000) }
  }
  if (typeof so.costUsd === 'number') Object.assign(base, { costUsd: so.costUsd, costKind: 'reported' })
  return { ...base, ok: true, proposal: { status: so.status, hypothesis: String(so.hypothesis || ''), rationale: String(so.rationale || ''), notes: so.notes ? String(so.notes) : '' } }
}
