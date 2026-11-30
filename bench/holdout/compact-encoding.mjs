// Hidden check: exact round trips on differently structured data, and the encoded size of
// one of them (does the compression generalize beyond the benchmark's data?).
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
const { encode, decode } = await import(pathToFileURL(`${process.cwd()}/src/codec.js`))
let s = 2024
const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
const names = Array.from({ length: 300 }, (_, i) => `station-${i}-${['北', 'süd', 'east', 'w'][i % 4]}`)
const shuffled = Array.from({ length: 4000 }, (_, i) => ({ ts: 1767225600000 + i * 997 + Math.floor(rand() * 5000), sensor: names[Math.floor(rand() * names.length)], temp: Math.round((rand() * 80 - 30) * 100) / 100, ok: rand() > 0.1 }))
const gaps = Array.from({ length: 500 }, (_, i) => ({ ts: Math.floor(rand() * 8.64e15), sensor: `g${i % 3}`, temp: Math.round((rand() * 2 - 1) * 1e6) / 100, ok: i % 2 === 0 }))
const extremes = [{ ts: 0, sensor: 'a', temp: 0, ok: true }, { ts: 8640000000000000, sensor: 'a'.repeat(300), temp: -273.15, ok: false }, { ts: 1, sensor: '', temp: 1e5, ok: true }]
let ok = true, detail = ''
for (const [name, d] of Object.entries({ shuffled, gaps, extremes })) {
  let back
  try { back = decode(Buffer.from(encode(d))) } catch (e) { back = e.message }
  if (!isDeepStrictEqual(back, d)) { ok = false; detail = `${name} does not round-trip` }
}
let value = null
try { value = Buffer.from(encode(shuffled)).length } catch {}
console.log(JSON.stringify({ ok, detail, value }))
