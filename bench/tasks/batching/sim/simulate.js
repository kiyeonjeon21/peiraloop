// A deterministic simulation of a batching request server.
// Requests arrive as a Poisson stream. A batch is dispatched to a free worker when it is full
// (batchSize requests) or when its oldest request has waited flushMs. A batch of n requests takes
// 1.5 ms + 0.08 ms per request, times a random jitter factor from 0.9 to 1.6.
export function simulate(cfg, { rate = 3000, seconds = 20, seed = 42, queueLimit = 20000 } = {}) {
  let s = seed
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const arrivals = []
  let t = 0
  const end = seconds * 1000
  while (true) {
    t += -Math.log(1 - rand()) / (rate / 1000)
    if (t > end) break
    arrivals.push(t)
  }
  const free = new Array(cfg.workers).fill(0)
  const latencies = []
  let dropped = 0
  let i = 0
  const pending = []
  let now = 0
  while (i < arrivals.length || pending.length) {
    // Admit arrivals up to now.
    while (i < arrivals.length && arrivals[i] <= now) {
      if (pending.length >= queueLimit) dropped++
      else pending.push(arrivals[i])
      i++
    }
    const w = free.indexOf(Math.min(...free))
    const workerFree = free[w] <= now
    const full = pending.length >= cfg.batchSize
    const due = pending.length > 0 && now - pending[0] >= cfg.flushMs
    const drain = i >= arrivals.length && pending.length > 0
    if (workerFree && (full || due || drain)) {
      const batch = pending.splice(0, cfg.batchSize)
      const service = (1.5 + 0.08 * batch.length) * (0.9 + 0.7 * rand())
      const done = now + service
      free[w] = done
      for (const a of batch) latencies.push(done - a)
      continue
    }
    // Advance to the next event.
    const next = [
      i < arrivals.length ? arrivals[i] : Infinity,
      pending.length ? Math.max(pending[0] + cfg.flushMs, free[w]) : Infinity,
      pending.length >= cfg.batchSize ? free[w] : Infinity,
    ].filter(x => x > now)
    now = next.length ? Math.min(...next) : now + 0.001
  }
  latencies.sort((a, b) => a - b)
  const p = q => latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))]
  return { p50_ms: p(0.5), p99_ms: p(0.99), completed: latencies.length, dropped }
}

export function validate(cfg) {
  const errors = []
  if (!Number.isInteger(cfg.batchSize) || cfg.batchSize < 1 || cfg.batchSize > 512) errors.push('batchSize must be an integer from 1 to 512')
  if (typeof cfg.flushMs !== 'number' || cfg.flushMs < 0 || cfg.flushMs > 100) errors.push('flushMs must be a number from 0 to 100')
  if (!Number.isInteger(cfg.workers) || cfg.workers < 1 || cfg.workers > 8) errors.push('workers must be an integer from 1 to 8')
  return errors
}
