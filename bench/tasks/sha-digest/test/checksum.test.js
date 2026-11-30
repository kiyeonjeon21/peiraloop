import { test } from 'node:test'
import assert from 'node:assert/strict'
import { digest } from '../src/checksum.js'

test('known vectors', () => {
  assert.equal(digest(Buffer.from('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(digest(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})
