import { test } from 'node:test'
import assert from 'node:assert/strict'
import { topWords } from '../src/wordfreq.js'
import { corpus, reference } from '../bench/corpus.js'

test('counts lowercased words with apostrophes', () => {
  assert.deepEqual(topWords("It's it IT, its; it's.", 3), [['it', 2], ["it's", 2], ['its', 1]])
})

test('breaks ties alphabetically and respects k', () => {
  assert.deepEqual(topWords('b a c b a c', 2), [['a', 2], ['b', 2]])
})

test('handles empty input and non-letters', () => {
  assert.deepEqual(topWords('', 5), [])
  assert.deepEqual(topWords('123 -- ?!', 5), [])
  assert.deepEqual(topWords('héllo wörld', 5), [['h', 1], ['llo', 1], ['rld', 1], ['w', 1]])
})

test('matches the reference on corpora it was not tuned on', () => {
  for (const seed of [1, 2, 3]) {
    const text = corpus({ words: 5000, vocabulary: 400, seed })
    assert.deepEqual(topWords(text, 25), reference(text, 25))
  }
})
