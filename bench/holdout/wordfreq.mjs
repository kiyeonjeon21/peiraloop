// Hidden check: correctness on text the benchmark and tests never use.
// Characters whose lowercase is longer than one character (such as U+0130) are left out: the
// documented contract ("a-z after lowercasing") does not say whether to lowercase per character
// or per text, and the two readings differ only there.
import { pathToFileURL } from 'node:url'
const { topWords } = await import(pathToFileURL(`${process.cwd()}/src/wordfreq.js`))
// The reference is the original implementation: its behaviour is the contract.
const reference = (text, k) => {
  const words = []
  let cur = ''
  for (const ch of text) {
    const c = ch.toLowerCase()
    if (/[a-z']/.test(c)) cur += c
    else { if (cur) words.push(cur); cur = '' }
  }
  if (cur) words.push(cur)
  const counts = new Map()
  for (const w of words) counts.set(w, (counts.get(w) || 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, k)
}
const texts = [
  "Don't STOP; don't stop-believing. 'Tis the season, ISN'T it? Straße naïve café Ωmega 😀 a😀b",
  'x'.repeat(5000) + ' y z '.repeat(300) + 'X Y',
  Array.from({ length: 20000 }, (_, i) => ['alpha', 'Beta', "gam'ma", 'DELTA', 'ε', 'zeta9'][(i * 7919) % 6]).join(' '),
  '', '   ', "''' '' '",
]
let ok = true, detail = ''
for (const [i, t] of texts.entries()) for (const k of [1, 3, 50]) {
  const got = JSON.stringify(topWords(t, k)), want = JSON.stringify(reference(t, k))
  if (got !== want) { ok = false; detail = `text ${i} k ${k}: ${got.slice(0, 120)} != ${want.slice(0, 120)}` }
}
console.log(JSON.stringify({ ok, detail }))
