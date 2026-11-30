// Prints {"metrics": {"p99_ms", "p50_ms", "dropped", "workers"}} for config.json. Deterministic.
import { readFileSync } from 'node:fs'
import { simulate, validate } from './simulate.js'
const cfg = JSON.parse(readFileSync('config.json', 'utf8'))
const errors = validate(cfg)
if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
const r = simulate(cfg)
console.log(JSON.stringify({ metrics: { p99_ms: r.p99_ms, p50_ms: r.p50_ms, dropped: r.dropped, workers: cfg.workers } }))
