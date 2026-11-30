// Prints {"metrics": {"bytes": <encoded size>, "correct": 0|1}}. Deterministic.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { readings } from './data.js'
import { encode } from '../src/codec.js'

const records = readings()
const buf = Buffer.from(encode(records))
const child = spawnSync(process.execPath, [fileURLToPath(new URL('./decode-child.js', import.meta.url))], { input: buf, maxBuffer: 64 << 20 })
let correct = 0
try { correct = child.status === 0 && isDeepStrictEqual(JSON.parse(child.stdout.toString()), records) ? 1 : 0 } catch {}
console.log(JSON.stringify({ metrics: { bytes: buf.length, correct } }))
