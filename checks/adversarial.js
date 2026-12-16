import assert from 'node:assert/strict'
import { canonicalize, verifyReceipt, verifyLedger } from '../agent/verify-ledger.js'
import { serve } from '../server/builds.js'
import '../docs/traces.js'
import '../docs/mutations.js'

const json = JSON.stringify
const current = '2026-current'
const counts = { flat: 0, nested: 0, controls: 0 }
const unique = new Set()

for (const { shape, row, text, code } of globalThis.mutationCases(serve)) {
  const result = verifyReceipt(row, text)
  if (code === null) {
    assert.deepEqual(result, { ok: true, verified: 1 })
    counts.controls++
  } else {
    assert.equal(result.ok, false)
    assert.equal(result.code, code)
    assert.ok(!unique.has(text))
    unique.add(text)
    counts[shape]++
  }
}
assert.deepEqual(counts, { flat: 448, nested: 448, controls: 128 })

const pairs = [
  ['1.23000', '123e-2'], ['-0e+23', '0'], ['1e400', '10e399'],
  ['"\\u0061"', '"a"'], ['{"2":1,"10":2}', '{"10":2,"2":1}'],
  ['[{"k":[],"s":"\\\\\\""}]', '[{"s":"\\\\\\"","k":[]}]']
]
for (const [a, b] of pairs) {
  assert.equal(canonicalize(a), canonicalize(b))
  assert.equal(canonicalize(canonicalize(a)), canonicalize(a))
}
const invalid = ['', '01', '+1', '1.', '.1', '1e', 'NaN', 'Infinity', '[1,]', '{"x":1,}',
  '{"a":1,"\\u0061":2}', '"\\v"', '"\n"', 'null true', '[', 'false\u00a0', '1e' + '9'.repeat(129),
  '10e' + '9'.repeat(128), '['.repeat(257) + '0' + ']'.repeat(257), ' '.repeat(1048577)]
for (const text of invalid) assert.throws(() => canonicalize(text), e => Boolean(e.code))

const rows = ['a', 'b'].map((origin, i) => ({ origin, version: current, body: [i, { 'a/b~': null }] }))
const receipts = rows.map(({ origin, version, body }) => ({ origin, requested: version, served: version, body }))
const [a, b] = receipts
const cases = [
  [[], [], 'row-count'], [rows, [b], 'row-count'], [rows, [...receipts, a], 'row-count'],
  [[rows[0], rows[0]], receipts, 'duplicate-origin'], [rows, [a, a], 'duplicate-origin'],
  [rows, [a, { ...b, body: a.body }], 'body-drift'], [rows, [a, { ...b, body: undefined }], 'missing-body'],
  [rows, [a, { ...b, origin: 1 }], 'invalid-origin'], [rows, [a, { ...b, served: '' }], 'invalid-served'],
  [[{ ...rows[0], version: null }, rows[1]], receipts, 'invalid-version']
]
for (const [ledger, client, code] of cases) assert.equal(verifyLedger(json(ledger), json(client)).code, code)
assert.deepEqual(verifyLedger(json(rows), json([b, a])), { ok: true, verified: 2 })
assert.equal(verifyReceipt(json(rows[0]), json({ ...a, body: [0, {}] })).path, '/body/1/a~1b~0')
assert.equal(verifyReceipt(json(rows[0]), json({ ...a, body: [0, { 'a/b~': {} }] })).ok, false)

// Recheck each turn against its original server row, including citations.
// Repeated citations are not additional HTTP receipts.
for (const [index, run] of globalThis.reverseRuns.entries()) {
  const results = run.turns.map(t => {
    const row = run.ledger.find(r => r.origin === t.origin)
    const result = verifyReceipt(json(row), json({ ...t, requested: t.version }))
    assert.equal(t.pass, true)
    assert.equal(t.mismatch, !result.ok)
    return result.ok ? 'supported' : result.code
  })
  assert.deepEqual(results, index ? ['supported', 'supported', 'supported']
    : ['supported', 'version-drift', 'version-drift'])
}
assert.equal(unique.size, 896)
console.log('Rejected ' + unique.size + '/' + unique.size + ' distinct mutations (' +
  counts.flat + ' flat, ' + counts.nested + ' nested). Accepted ' + counts.controls + ' controls.')
console.log('Also passed ' + pairs.length + ' canonical pairs, ' + invalid.length +
  ' invalid/limit cases, ' + cases.length + ' ledger rejections, reordered ledger, pointer checks and 6 captured turns.')
