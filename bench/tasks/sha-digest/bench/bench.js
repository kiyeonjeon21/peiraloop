// Prints {"metrics": {"ms": <time to digest 128 MiB>, "correct": 0|1}}.
import { createHash } from 'node:crypto'
import { bytes } from './data.js'
import { digest } from '../src/checksum.js'

const buf = bytes(128 << 20, 7)
const start = performance.now()
const got = digest(buf)
const ms = performance.now() - start
const correct = got === createHash('sha256').update(buf).digest('hex') ? 1 : 0
console.log(JSON.stringify({ metrics: { ms, correct } }))
