// Prints {"metrics": {"ms": <time for all pairs>, "correct": 0|1}}.
import { pairs, reference } from './data.js'
import { distance } from '../src/distance.js'

const data = pairs()
const expected = data.map(([a, b]) => reference(a, b))
const start = performance.now()
const got = data.map(([a, b]) => distance(a, b))
const ms = performance.now() - start
const correct = got.every((d, i) => d === expected[i]) ? 1 : 0
console.log(JSON.stringify({ metrics: { ms, correct } }))
