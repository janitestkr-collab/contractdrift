export function serve(version) {
  const duration_ms = 12500
  if (version === '2026-current') return { duration_ms }
  if (version === '2024-legacy') return { duration_ms, duration_s: duration_ms / 1000 }
  throw new Error('unsupported contract')
}
