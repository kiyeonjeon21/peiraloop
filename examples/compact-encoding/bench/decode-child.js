// Decodes stdin in a separate process, so the decoder sees only the encoded bytes.
import { decode } from '../src/codec.js'
const chunks = []
process.stdin.on('data', c => chunks.push(c))
process.stdin.on('end', () => process.stdout.write(JSON.stringify(decode(Buffer.concat(chunks)))))
