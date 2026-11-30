// Runs the comparative benchmark: every task x arm x repetition, sequentially (parallel runs
// would contend for the machine and bias the measurements). Resumable: finished entries in
// results.jsonl are skipped. Usage: node bench/run.mjs <results-dir> [reps] [maxTotalUsd]
import { appendFileSync, existsSync, readFileSync, mkdirSync, cpSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { TASKS, LIMITS, AGENT, setupTask, workBase, armOneShot, armNaiveLoop, armPeiraloop, armOptuna, finalMeasure, cleanup } from './lib.mjs'
import { rng } from '../plugin/core/util.mjs'

const [outDir, repsArg = '3', capArg = '20'] = process.argv.slice(2)
if (!outDir) { console.error('usage: node bench/run.mjs <results-dir> [reps] [maxTotalUsd]'); process.exit(2) }
mkdirSync(outDir, { recursive: true })
const resultsPath = join(outDir, 'results.jsonl')
const done = existsSync(resultsPath) ? readFileSync(resultsPath, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
const key = (t, a, r) => `${t}/${a}/${r}`
const finished = new Set(done.map(d => key(d.task, d.arm, d.rep)))
let total = done.reduce((s, d) => s + (d.spend?.costUsd || 0), 0)
const cap = Number(capArg)
const log = m => console.error(`[bench ${new Date().toTimeString().slice(0, 8)}] ${m}`)
writeFileSync(join(outDir, 'config.json'), JSON.stringify({ limits: LIMITS, agent: AGENT, tasks: Object.keys(TASKS), reps: Number(repsArg), node: process.version, startedAt: new Date().toISOString() }, null, 2))

const ARMS = { 'one-shot': armOneShot, 'naive-loop': armNaiveLoop, peiraloop: armPeiraloop, optuna: armOptuna }
for (let rep = 1; rep <= Number(repsArg); rep++) {
  for (const task of Object.keys(TASKS)) {
    const arms = Object.keys(ARMS).filter(a => a !== 'optuna' || task === 'batching')
    const r = rng(`${task}-${rep}`)
    arms.sort(() => r() - 0.5)
    for (const arm of arms) {
      if (finished.has(key(task, arm, rep))) continue
      if (total >= cap) { log(`stopping: total spend $${total.toFixed(2)} reached the cap of $${cap}`); process.exit(0) }
      const id = `${task}-${arm}-${rep}`
      const work = join(workBase(), id)
      log(`${id}: start (total so far $${total.toFixed(2)})`)
      const started = Date.now()
      const { repo, spec, baseline } = setupTask(task, join(work, 'repo'))
      let result
      try {
        const armOut = await ARMS[arm]({ repo, spec, baseline, work, rep })
        const armMs = Date.now() - started
        const measured = await finalMeasure({ task, repo, spec, baseline, final: armOut.final, work, seed: `${id}:final` })
        result = { task, arm, rep, armMs, spend: armOut.spend, claimed: armOut.claimed, final: armOut.final, detail: armOut.detail, measured }
        // Keep the final code, so every result can be inspected and re-measured later.
        mkdirSync(join(outDir, 'diffs'), { recursive: true })
        writeFileSync(join(outDir, 'diffs', `${id}.diff`), execFileSync('git', ['diff', baseline, armOut.final], { cwd: repo, encoding: 'utf8', maxBuffer: 64 << 20 }))
        if (arm === 'peiraloop' && armOut.detail.evidence) cpSync(armOut.detail.evidence, join(outDir, 'evidence', id), { recursive: true })
      } catch (e) {
        result = { task, arm, rep, armMs: Date.now() - started, error: e.stack || String(e) }
      }
      appendFileSync(resultsPath, JSON.stringify(result) + '\n')
      total += result.spend?.costUsd || 0
      log(`${id}: ${result.error ? `ERROR ${result.error.split('\n')[0]}` : `${result.measured.verified ? 'verified' : 'not verified'} ${result.measured.effect != null ? (result.measured.effect * 100).toFixed(1) + '%' : ''}, claimed ${result.claimed}, $${(result.spend?.costUsd || 0).toFixed(2)}, ${Math.round(result.armMs / 1000)} s`}`)
      cleanup(repo, work)
    }
  }
}
log(`done; total spend $${total.toFixed(2)}`)
