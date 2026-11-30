// Encode sensor readings to bytes and back. decode(encode(records)) must equal records exactly.
// A record is { ts: integer milliseconds, sensor: string, temp: number with at most 2 decimals, ok: boolean }.

export function encode(records) {
  return Buffer.from(JSON.stringify(records), 'utf8')
}

export function decode(buf) {
  return JSON.parse(Buffer.from(buf).toString('utf8'))
}
