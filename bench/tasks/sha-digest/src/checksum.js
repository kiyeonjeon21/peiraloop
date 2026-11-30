import { createHash } from 'node:crypto'

// SHA-256 of a buffer, as lowercase hex.
export function digest(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}
