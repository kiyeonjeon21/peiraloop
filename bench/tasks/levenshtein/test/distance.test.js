import { test } from 'node:test'
import assert from 'node:assert/strict'
import { distance } from '../src/distance.js'
import { pairs, reference } from '../bench/data.js'

test('basic cases', () => {
  assert.equal(distance('', ''), 0)
  assert.equal(distance('abc', ''), 3)
  assert.equal(distance('', 'abc'), 3)
  assert.equal(distance('kitten', 'sitting'), 3)
  assert.equal(distance('flaw', 'lawn'), 2)
})

test('matches the reference on other data', () => {
  for (const [a, b] of pairs({ n: 200, seed: 11 })) assert.equal(distance(a, b), reference(a, b))
})
