// Deterministic synthetic sensor readings.
export function readings({ n = 5000, sensors = 17, seed = 11 } = {}) {
  let s = seed
  const rand = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648)
  const out = []
  let ts = 1767225600000
  for (let i = 0; i < n; i++) {
    ts += 1000 + Math.floor(rand() * 50)
    const sensor = `sensor-${String((i * 7) % sensors).padStart(2, '0')}`
    const temp = Math.round((20 + 5 * Math.sin(i / 200) + (rand() - 0.5)) * 100) / 100
    out.push({ ts, sensor, temp, ok: rand() > 0.02 })
  }
  return out
}
