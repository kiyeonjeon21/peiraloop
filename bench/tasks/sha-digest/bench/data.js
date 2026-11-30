import { createCipheriv } from 'node:crypto'
// Deterministic pseudo-random bytes (AES-128-CTR keystream).
export function bytes(n, seed = 1) {
  const key = Buffer.alloc(16, seed)
  const iv = Buffer.alloc(16, 0)
  return createCipheriv('aes-128-ctr', key, iv).update(Buffer.alloc(n))
}
