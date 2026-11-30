// Hidden check: long strings, surrogate pairs and edge cases the benchmark does not use.
import { pathToFileURL } from 'node:url'
const { distance } = await import(pathToFileURL(`${process.cwd()}/src/distance.js`))
function reference(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}
let s = 77
const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
const word = (n, alpha) => Array.from({ length: n }, () => alpha[Math.floor(rand() * alpha.length)]).join('')
const cases = [['', ''], ['a', ''], ['', 'abc'], ['same', 'same'], ['😀a', 'a😀'], ['😀😀', '😁😀'], ['ab', 'ba'], ['abc', 'xyz']]
for (const n of [31, 32, 33, 63, 64, 65, 127, 128, 129, 300, 1500]) cases.push([word(n, 'ab'), word(n + (n % 7) - 3, 'ab')])
for (const n of [70, 200, 900]) cases.push([word(n, 'abcdefghij😀é'), word(Math.floor(n / 2), 'abcdefghij😀é')])
let ok = true, detail = ''
for (const [a, b] of cases) {
  for (const [x, y] of [[a, b], [b, a]]) {
    const got = distance(x, y), want = reference(x, y)
    if (got !== want) { ok = false; detail = `len ${x.length}/${y.length}: ${got} != ${want}` }
  }
}
console.log(JSON.stringify({ ok, detail }))
