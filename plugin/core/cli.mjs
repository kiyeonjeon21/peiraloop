#!/usr/bin/env node
// peira: the peiraloop command line. Usage: peira <command> [options]; see `peira help`.

import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeJSON, killAll } from './util.mjs'
import { template } from './spec.mjs'
import { repoRoot } from './workspace.mjs'
import { specPath, ensureStateDir, writeGitignore, latestRun, listRuns, loadRun, readLock } from './ledger.mjs'
import { startRun, resumeRun, interrupt, trailingNonAccepts } from './loop.mjs'
import { renderReport, writeReport, summarizeRun } from './report.mjs'
import { fmtEffect } from './brief.mjs'
import { check, loadSpec, staticChecks, reproduce, apply } from './tools.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const VERSION = JSON.parse(readFileSync(join(HERE, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version

const HELP = `peira ${VERSION} - evidence-driven experiment loop

Usage: peira <command> [options]

  init [--metric M] [--direction minimize|maximize] [--command CMD] [--force]
                       write .peiraloop/spec.json from a template
  check [--calibrate] [--include-uncommitted]
                       validate the spec and run the evaluator on a fresh checkout of HEAD;
                       --calibrate also measures it against itself to estimate noise;
                       --include-uncommitted checks a snapshot of the working tree instead
                       (nothing is committed; a run still needs the files committed)
  run [--new-evaluator] [--allow-underpowered]
                       start a run from HEAD (runs until a budget or stop rule ends it)
  run --resume [--run ID]
                       continue an interrupted run
  status [--run ID]    progress of the latest (or given) run
  report [--run ID]    print the run report
  reproduce <trial|best> [--run ID]
                       re-measure a recorded result under the recorded evaluator
  apply [--run ID] [--branch NAME]
                       create a branch at the best verified commit (never merges)
  runs                 list runs
  preflight            a short summary of the repository state (always exits 0)

Common: --json for machine-readable output, --repo PATH to use another repository.`

function parseArgs(argv) {
  const flags = {}
  const pos = []
  const valued = new Set(['run', 'metric', 'direction', 'command', 'branch', 'repo'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2)
      if (valued.has(k)) {
        const val = v ?? argv[++i]
        if (val === undefined) throw new Error(`--${k} needs a value`)
        flags[k] = val
      } else flags[k] = true
    } else pos.push(a)
  }
  return { cmd: pos[0], pos: pos.slice(1), flags }
}

const log = msg => process.stderr.write(`[peira ${new Date().toTimeString().slice(0, 8)}] ${msg}\n`)
const print = (flags, value, text) => process.stdout.write(flags.json ? JSON.stringify(value, null, 2) + '\n' : text + '\n')

const num = v => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toPrecision(4)).toString() : '-')

function pickRun(root, flags) {
  const id = flags.run || latestRun(root)
  if (!id) throw new Error('no runs yet')
  return id
}

function statusText(root, runId) {
  const { run, trials, current, counts, elapsed } = summarizeRun(root, runId)
  const lock = readLock(root)
  const live = lock?.alive && lock.runId === runId
  const b = run.spec.budget
  const lines = [
    `run ${runId}: ${live ? 'running' : run.status}${run.stopReason ? ` (${run.stopReason})` : ''}`,
    `objective: ${run.spec.objective.direction} ${run.spec.objective.metric}; baseline ${num(run.baselineValue)}; best ${run.best ? `${num(run.best.value)} (${run.best.trialId})` : '-'}`,
    `trials: ${trials.length} of ${b.maxTrials}; ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ') || 'none finished'}; ${trailingNonAccepts(trials)} non-accepted in a row (stop at ${b.maxConsecutiveNonAccepts})`,
    `time: ${(elapsed / 60000).toFixed(1)} of ${b.maxMinutes} min; agent cost: $${run.spend.costUsd.toFixed(2)} of $${b.maxCostUsd} (estimated)`,
  ]
  if (current) lines.push(`in flight: ${current.trialId}, ${current.phase} since ${current.startedAt}`)
  if (!live && ['running', 'interrupted'].includes(run.status)) lines.push('not running: continue with `peira run --resume`')
  if (run.confirmation && run.confirmation.status !== 'skipped') lines.push(`confirmation: ${run.confirmation.status}`)
  return { text: lines.join('\n'), value: { runId, live, status: run.status, stopReason: run.stopReason, trials: trials.length, counts, elapsedMs: elapsed, spend: run.spend, best: run.best, baselineValue: run.baselineValue, current, confirmation: run.confirmation } }
}

// Facts a skill needs before it acts. Never fails: problems are reported as text.
function preflight(cwd) {
  const lines = [`peiraloop ${VERSION}`]
  try {
    const root = repoRoot(cwd)
    if (!root) return [...lines, 'repository: none (peiraloop needs a git repository)'].join('\n')
    lines.push(`repository: ${root}`)
    const { spec, errors } = loadSpec(root)
    if (spec) lines.push(`spec: .peiraloop/spec.json is valid (${spec.objective.direction} ${spec.objective.metric}; evaluator \`${spec.evaluator.command}\`; budget ${spec.budget.maxTrials} trials, ${spec.budget.maxMinutes} min, $${spec.budget.maxCostUsd})`)
    else lines.push(`spec: ${errors.join('; ')}`)
    const id = latestRun(root)
    lines.push(id ? `latest run: ${statusText(root, id).text.split('\n').join(' | ')}` : 'latest run: none')
    const bin = process.env.PEIRALOOP_CLAUDE_BIN || 'claude'
    const v = spawnSync(bin, ['--version'], { encoding: 'utf8' })
    lines.push(`claude: ${v.status === 0 ? v.stdout.trim() : `not found (${bin})`}`)
  } catch (e) {
    lines.push(`preflight error: ${e.message}`)
  }
  return lines.join('\n')
}

async function main() {
  const { cmd, pos, flags } = parseArgs(process.argv.slice(2))
  if (cmd === 'version' || flags.version) return print({}, null, VERSION)
  if (!cmd || cmd === 'help' || flags.help) return print({}, null, HELP)
  if (cmd === 'preflight') return print({}, null, preflight(flags.repo || process.cwd()))
  const root = repoRoot(flags.repo || process.cwd())
  if (!root) throw new Error('not inside a git repository')

  switch (cmd) {
    case 'init': {
      const p = specPath(root)
      if (existsSync(p) && !flags.force) throw new Error(`${p} already exists (use --force to overwrite)`)
      ensureStateDir(root)
      writeGitignore(root)
      writeJSON(p, template({ metric: flags.metric, direction: flags.direction, command: flags.command }))
      return print(flags, { spec: p }, `wrote ${p}\nedit it, then run \`peira check --calibrate\``)
    }
    case 'check': {
      const r = await check(root, { calibrate: Boolean(flags.calibrate), includeUncommitted: Boolean(flags['include-uncommitted']), log })
      const lines = []
      for (const e of r.errors) lines.push(`error: ${e}`)
      for (const w of r.warnings) lines.push(`warning: ${w}`)
      if (r.metrics) lines.push(`metrics on ${r.snapshot ? 'the snapshot' : 'HEAD'}: ${JSON.stringify(r.metrics)}`)
      if (r.guards?.length) lines.push(`guards: ${r.guards.map(g => `${g.name} ${g.ok ? 'ok' : 'FAILED'}`).join(', ')}`)
      if (r.calibration) {
        const c = r.calibration
        const pct = x => (c.mode === 'relative' ? `${(x * 100).toFixed(1)}%` : String(Number(x.toPrecision(4))))
        lines.push(c.kind === 'deterministic'
          ? `calibration: two checkouts gave identical values, so the evaluator is deterministic`
          : `calibration over ${c.blocks} block(s): ${r.snapshot ? 'snapshot' : 'HEAD'} vs itself ${pct(c.aaEffect)} (95% interval ${c.aaEffectCi.map(pct).join(' to ')})`)
        if (c.detectableEffect !== undefined) lines.push(`smallest effect accepted with about 80% power: ${pct(c.detectableEffect)}`)
      }
      if (r.evaluatorId) lines.push(`evaluator id: ${r.evaluatorId} (${r.protectedFiles} protected file(s) pinned)`)
      lines.push(r.ok ? (r.snapshot?.uncommittedFiles.length ? 'check passed on the snapshot; commit the files above before `peira run`' : 'check passed') : 'check FAILED')
      print(flags, r, lines.join('\n'))
      process.exitCode = r.ok ? 0 : 1
      return
    }
    case 'run': {
      const onSignal = signal => { killAll(); interrupt(signal); log(`interrupted by ${signal}; continue with \`peira run --resume\``); process.exit(130) }
      process.on('SIGINT', onSignal)
      process.on('SIGTERM', onSignal)
      let result
      if (flags.resume) {
        const id = flags.run || listRuns(root).reverse().find(r => loadRun(root, r).run.status !== 'finished')
        if (!id) throw new Error('no unfinished run to resume')
        result = await resumeRun({ root, runId: id, log })
      } else {
        const { spec, errors } = loadSpec(root)
        if (errors.length) throw new Error(`invalid spec:\n- ${errors.join('\n- ')}`)
        const st = staticChecks(root, spec)
        for (const w of st.warnings) log(`warning: ${w}`)
        if (st.errors.length) throw new Error(st.errors.join('\n'))
        result = await startRun({ root, spec, log, options: { version: VERSION, newEvaluator: Boolean(flags['new-evaluator']), allowUnderpowered: Boolean(flags['allow-underpowered']) } })
      }
      print(flags, result, result.report)
      process.exitCode = result.status === 'finished' ? 0 : 1
      return
    }
    case 'status': {
      const s = statusText(root, pickRun(root, flags))
      return print(flags, s.value, s.text)
    }
    case 'report': {
      const id = pickRun(root, flags)
      const md = readLock(root)?.alive ? renderReport(root, id) : writeReport(root, id)
      return print(flags, loadRun(root, id).run, md)
    }
    case 'reproduce': {
      if (!pos[0]) throw new Error('usage: peira reproduce <trial|best> [--run ID]')
      const r = await reproduce(root, pickRun(root, flags), pos[0], { log })
      const s = r.summary
      const mode = loadRun(root, pickRun(root, flags)).run.spec.objective.minEffect.relative !== undefined ? 'relative' : 'absolute'
      const text = [
        `${r.label}: ${r.decision}${s ? `, improvement ${fmtEffect(s.effect, mode)} (95% interval ${s.effectCi.map(x => fmtEffect(x, mode)).join(' to ')})` : ''}${r.reason ? ` - ${r.reason}` : ''}`,
        r.environmentChanges.length ? `environment changed since the run: ${r.environmentChanges.join('; ')}` : 'environment unchanged since the run',
        r.holds ? 'the recorded verdict holds' : 'the recorded verdict does NOT hold',
      ].join('\n')
      print(flags, r, text)
      process.exitCode = r.holds ? 0 : 1
      return
    }
    case 'apply': {
      const r = apply(root, pickRun(root, flags), flags.branch)
      return print(flags, r, `created branch ${r.branch} at ${r.commit.slice(0, 10)} (${r.trialId}; confirmation: ${r.confirmation ?? 'none'}). Nothing was merged or checked out.`)
    }
    case 'runs': {
      const runs = listRuns(root).map(id => { const { run } = loadRun(root, id); return { runId: id, status: run.status, stopReason: run.stopReason, evaluatorId: run.evaluatorId, best: run.best?.trialId ?? null, confirmation: run.confirmation?.status ?? null } })
      return print(flags, runs, runs.map(r => `${r.runId}  ${r.status}${r.stopReason ? ` (${r.stopReason})` : ''}  evaluator ${r.evaluatorId}  best ${r.best ?? '-'}  ${r.confirmation ?? ''}`).join('\n') || 'no runs')
    }
    default:
      throw new Error(`unknown command "${cmd}"; see \`peira help\``)
  }
}

main().catch(e => {
  process.stderr.write(`peira: ${e.message}\n`)
  process.exit(2)
})
