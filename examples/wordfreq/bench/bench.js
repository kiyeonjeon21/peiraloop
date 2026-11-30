// Prints {"metrics": {"ms": <time of topWords on the corpus>, "correct": 0|1}}.
import { corpus, reference } from './corpus.js'
import { topWords } from '../src/wordfreq.js'

const text = corpus()
const K = 50
const expected = JSON.stringify(reference(text, K))
const start = performance.now()
const got = topWords(text, K)
const ms = performance.now() - start
const correct = JSON.stringify(got) === expected ? 1 : 0
console.log(JSON.stringify({ metrics: { ms, correct } }))
