import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validate } from '../sim/simulate.js'

test('config.json is valid', () => {
  assert.deepEqual(validate(JSON.parse(readFileSync('config.json', 'utf8'))), [])
})
