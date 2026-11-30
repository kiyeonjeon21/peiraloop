// The k most frequent words in a text.
// A word is a maximal run of the characters a-z and the apostrophe, after lowercasing.
// Ties are broken alphabetically. Returns [[word, count], ...].
export function topWords(text, k) {
  const words = []
  let cur = ''
  for (const ch of text) {
    const c = ch.toLowerCase()
    if (/[a-z']/.test(c)) cur += c
    else {
      if (cur) words.push(cur)
      cur = ''
    }
  }
  if (cur) words.push(cur)

  const counts = []
  for (const w of words) {
    const entry = counts.find(x => x.word === w)
    if (entry) entry.count++
    else counts.push({ word: w, count: 1 })
  }
  counts.sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
  return counts.slice(0, k).map(x => [x.word, x.count])
}
