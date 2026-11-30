import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, decode } from '../src/codec.js'
import { readings } from '../bench/data.js'

const roundTrip = records => decode(encode(records))

test('round-trips datasets it was not tuned on', () => {
  for (const seed of [1, 2, 3]) {
    const r = readings({ n: 1500, sensors: 5 + seed * 7, seed })
    assert.deepEqual(roundTrip(r), r)
  }
})

test('round-trips unstructured data: random sensors, timestamps and temperatures', () => {
  let s = 99
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const r = Array.from({ length: 2000 }, () => ({
    ts: 1767225600000 + Math.floor(rand() * 1e9),
    sensor: `s-${Math.floor(rand() * 40)}`,
    temp: Math.round((rand() * 100 - 50) * 100) / 100,
    ok: rand() > 0.5,
  }))
  assert.deepEqual(roundTrip(r), r)
})

test('round-trips edge cases', () => {
  assert.deepEqual(roundTrip([]), [])
  const odd = [
    { ts: 0, sensor: '', temp: -40.25, ok: false },
    { ts: 8640000000000, sensor: 'ünïcode-センサー', temp: 0, ok: true },
    { ts: 1, sensor: 'a', temp: 99.99, ok: true },
    { ts: 1, sensor: 'a', temp: -0.01, ok: true },
  ]
  assert.deepEqual(roundTrip(odd), odd)
})

test('returns a Buffer or Uint8Array', () => {
  assert.ok(encode([]) instanceof Uint8Array)
})
