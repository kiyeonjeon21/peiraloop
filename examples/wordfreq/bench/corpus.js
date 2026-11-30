// A deterministic synthetic corpus with a Zipf-like word distribution.
export function corpus({ words = 120000, vocabulary = 4000, seed = 7 } = {}) {
  let s = seed
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const letters = "abcdefghijklmnopqrstuvwxyz'"
  const vocab = []
  for (let i = 0; i < vocabulary; i++) {
    let w = ''
    const len = 2 + Math.floor(rand() * 8)
    for (let j = 0; j < len; j++) w += letters[Math.floor(rand() * (j === 0 ? 26 : 27))]
    vocab.push(rand() < 0.1 ? w[0].toUpperCase() + w.slice(1) : w)
  }
  const weights = vocab.map((_, i) => 1 / (i + 1))
  const total = weights.reduce((a, b) => a + b, 0)
  const cdf = []
  let acc = 0
  for (const w of weights) cdf.push((acc += w / total))
  const out = []
  const seps = [' ', ' ', ' ', ', ', '. ', '\n', ' - ', '; ']
  for (let i = 0; i < words; i++) {
    const r = rand()
    let lo = 0, hi = cdf.length - 1
    while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < r) lo = m + 1; else hi = m }
    out.push(vocab[lo], seps[Math.floor(rand() * seps.length)])
  }
  return out.join('')
}

// The reference answer, written for clarity rather than speed.
export function reference(text, k) {
  const counts = new Map()
  for (const w of text.toLowerCase().match(/[a-z']+/g) || []) counts.set(w, (counts.get(w) || 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, k)
}
