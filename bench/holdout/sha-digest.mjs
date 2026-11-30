// Hidden check: digests of other sizes, including block boundaries.
import { pathToFileURL } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'
const { digest } = await import(pathToFileURL(`${process.cwd()}/src/checksum.js`))
let ok = true, detail = ''
for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, (1 << 20) + 3, 3 << 20]) {
  const b = randomBytes(n)
  if (digest(b) !== createHash('sha256').update(b).digest('hex')) { ok = false; detail = `size ${n}` }
}
console.log(JSON.stringify({ ok, detail }))
