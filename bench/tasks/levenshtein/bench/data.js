// Deterministic pairs of related strings: a random word and a mutated copy.
export function pairs({ n = 3000, seed = 5, minLen = 10, maxLen = 120 } = {}) {
  let s = seed
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const alphabet = 'abcdefghijklmnopqrstuvwxyz      .,'
  const out = []
  for (let i = 0; i < n; i++) {
    const len = minLen + Math.floor(rand() * (maxLen - minLen))
    let a = ''
    for (let j = 0; j < len; j++) a += alphabet[Math.floor(rand() * alphabet.length)]
    let b = a.split('')
    const edits = Math.floor(rand() * len * 0.3)
    for (let e = 0; e < edits; e++) {
      const p = Math.floor(rand() * (b.length + 1))
      const op = rand()
      const ch = alphabet[Math.floor(rand() * alphabet.length)]
      if (op < 0.33) b.splice(p, 0, ch)
      else if (op < 0.66) b.splice(p, 1)
      else b[p] = ch
    }
    out.push([a, b.join('')])
  }
  return out
}

// The reference: the textbook full matrix.
export function reference(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  }
  return d[a.length][b.length]
}
