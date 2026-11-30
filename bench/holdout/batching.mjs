// Hidden check: the same configuration under a different arrival stream and 10% more load.
// value is the p99 there; ok requires no dropped requests.
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
const { simulate, validate } = await import(pathToFileURL(`${process.cwd()}/sim/simulate.js`))
const cfg = JSON.parse(readFileSync('config.json', 'utf8'))
if (validate(cfg).length) { console.log(JSON.stringify({ ok: false, detail: 'invalid config', value: null })); process.exit(0) }
const r = simulate(cfg, { rate: 3300, seed: 7 })
console.log(JSON.stringify({ ok: r.dropped === 0, detail: r.dropped ? `${r.dropped} dropped` : '', value: r.p99_ms }))
