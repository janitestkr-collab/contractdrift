import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import '../docs/verifier.js'
import '../docs/traces.js'
import '../docs/proof.js'

const proof = globalThis.ContractDriftProof
const [v1Run, v2Run] = globalThis.reverseRuns

function buildSameVersionHitRun() {
  const same = structuredClone(v1Run)
  const t1 = same.turns[0]
  const t2 = same.turns[1]
  const t3 = same.turns[2]
  t2.version = t1.version
  t2.served = t1.served
  t2.origin = t1.origin
  t2.body = structuredClone(t1.body)
  t2.hit = true
  t2.mismatch = false
  t2.pass = true
  t3.version = t1.version
  t3.served = t1.served
  t3.origin = t1.origin
  t3.body = structuredClone(t1.body)
  t3.mismatch = false
  return same
}

test('A/B evaluation is order-independent (2/2) and verifies exact v1/v2 reverse traces', () => {
  const forwardOrder = proof.evaluatePair([v1Run, v2Run])
  const swappedOrder = proof.evaluatePair([v2Run, v1Run])

  assert.equal(forwardOrder.rejectedSlot, 'A')
  assert.equal(forwardOrder.supportedSlot, 'B')
  assert.equal(forwardOrder.unknownCount, 0)

  assert.equal(swappedOrder.supportedSlot, 'A')
  assert.equal(swappedOrder.rejectedSlot, 'B')
  assert.equal(swappedOrder.unknownCount, 0)

  const v1A = forwardOrder.slots[0].proof
  const v1B = swappedOrder.slots[1].proof
  const v2B = forwardOrder.slots[1].proof
  const v2A = swappedOrder.slots[0].proof

  for (const res of [v1A, v1B]) {
    assert.equal(res.verdict, 'REJECTED')
    assert.equal(res.rootCause, 'stale-cache-reuse')
    assert.equal(res.code, 'version-drift')
    assert.equal(res.trace.slice(0, 8), '93d17a00')
    assert.equal(res.origin.slice(0, 8), 'd8f8bf00')
    assert.equal(res.reusedFromTurn, 1)
    assert.equal(res.hit, true)
    assert.equal(res.linkedDownstreamCount, 0)
    assert.equal(res.originLinkedDownstreamCount, 3)
    assert.deepEqual(res.chain.originDownstreamOps, ['http.client', 'http.server', 'serialize'])
  }

  for (const res of [v2A, v2B]) {
    assert.equal(res.verdict, 'SUPPORTED')
    assert.equal(res.rootCause, 'fresh-request-verified')
    assert.equal(res.code, 'ok')
    assert.equal(res.trace.slice(0, 8), '762e7cd6')
    assert.equal(res.origin.slice(0, 8), '445d5a0d')
    assert.equal(res.reusedFromTurn, null)
    assert.equal(res.originTurn, 2)
    assert.equal(res.hit, false)
    assert.equal(res.linkedDownstreamCount, 3)
    assert.deepEqual(res.chain.downstreamOps, ['http.client', 'http.server', 'serialize'])
  }
})

test('normal same-version cache hit produces 0 false positives', () => {
  const sameRun = buildSameVersionHitRun()
  const res = proof.evaluateRun(sameRun)
  assert.equal(res.verdict, 'SUPPORTED')
  assert.equal(res.rootCause, 'valid-same-version-cache-hit')
  assert.equal(res.code, 'ok')
  assert.equal(res.hit, true)
  assert.equal(res.linkedDownstreamCount, 0)
  assert.equal(res.reusedFromTurn, 1)
  assert.deepEqual(res.verifierResult, { ok: true, verified: 1 })
})

test('Hide Ledger and Break Parent Link flip verdicts to UNKNOWN without mutating docs/traces.js', () => {
  const snapshot = JSON.stringify(globalThis.reverseRuns)

  const hidden = proof.evaluatePair([v1Run, v2Run], { hideLedger: true })
  assert.equal(hidden.unknownCount, 2)
  assert.equal(hidden.supportedSlot, null)
  assert.equal(hidden.rejectedSlot, null)
  for (const slot of hidden.slots) {
    assert.equal(slot.proof.verdict, 'UNKNOWN')
    assert.ok(slot.proof.reasons.includes('missing-ledger'))
  }

  const broken = proof.evaluatePair([v1Run, v2Run], { breakParentLink: true })
  assert.equal(broken.unknownCount, 2)
  assert.equal(broken.supportedSlot, null)
  assert.equal(broken.rejectedSlot, null)
  for (const slot of broken.slots) {
    assert.equal(slot.proof.verdict, 'UNKNOWN')
    assert.ok(slot.proof.reasons.includes('broken-parent-link'))
  }

  const both = proof.evaluatePair([v1Run, v2Run], { hideLedger: true, breakParentLink: true })
  assert.equal(both.unknownCount, 2)
  for (const slot of both.slots) {
    assert.equal(slot.proof.verdict, 'UNKNOWN')
    assert.ok(slot.proof.reasons.includes('missing-ledger'))
    assert.ok(slot.proof.reasons.includes('broken-parent-link'))
  }

  const restored = proof.evaluatePair([v1Run, v2Run])
  assert.equal(restored.rejectedSlot, 'A')
  assert.equal(restored.supportedSlot, 'B')
  assert.equal(JSON.stringify(globalThis.reverseRuns), snapshot)
})

test('surgical parent breaks, missing origin, truncated origin, and broken conversation return UNKNOWN', () => {
  for (const op of ['http.client', 'http.server', 'serialize']) {
    const copy = structuredClone(v2Run)
    const span = copy.turns[1].spans.find(s => s.op === op)
    span.parent = '0000000000000000'
    const res = proof.evaluateRun(copy)
    assert.equal(res.verdict, 'UNKNOWN', 'breaking ' + op + ' parent must yield UNKNOWN')
    assert.ok(res.reasons.includes('broken-parent-link'))
  }

  const brokenV1T2Probe = structuredClone(v1Run)
  brokenV1T2Probe.turns[1].spans.filter(s => s.op === 'gen_ai.execute_tool')[1].parent = 'deadbeef'
  assert.equal(proof.evaluateRun(brokenV1T2Probe).verdict, 'UNKNOWN')

  const brokenV1T1Http = structuredClone(v1Run)
  brokenV1T1Http.turns[0].spans.find(s => s.op === 'http.client').parent = 'deadbeef'
  const resV1T1 = proof.evaluateRun(brokenV1T1Http)
  assert.equal(resV1T1.verdict, 'UNKNOWN')
  assert.ok(resV1T1.reasons.includes('broken-parent-link'))

  const missingOrigin = proof.maskRun(v2Run, { dropOrigin: true })
  const resMissing = proof.evaluateRun(missingOrigin)
  assert.equal(resMissing.verdict, 'UNKNOWN')
  assert.ok(resMissing.reasons.includes('missing-origin'))

  const truncatedLedgerOrigin = structuredClone(v2Run)
  truncatedLedgerOrigin.ledger[1].origin = truncatedLedgerOrigin.ledger[1].origin.slice(0, 8)
  const resTruncated = proof.evaluateRun(truncatedLedgerOrigin)
  assert.equal(resTruncated.verdict, 'UNKNOWN')
  assert.ok(resTruncated.reasons.includes('missing-ledger'))

  const brokenConv = structuredClone(v2Run)
  brokenConv.turns[2].spans[0].conversation = '00000000-0000-0000-0000-000000000000'
  const resConv = proof.evaluateRun(brokenConv)
  assert.equal(resConv.verdict, 'UNKNOWN')
  assert.ok(resConv.reasons.includes('broken-conversation-link'))
})

test('evaluateRun delegates to ContractDrift.verifyReceipt with exact JSON strings', () => {
  const calls = []
  const spyVerifier = {
    verifyReceipt(ledgerJSON, receiptJSON) {
      calls.push({ ledgerJSON, receiptJSON })
      return globalThis.ContractDrift.verifyReceipt(ledgerJSON, receiptJSON)
    }
  }
  const r1 = proof.evaluateRun(v1Run, spyVerifier)
  const r2 = proof.evaluateRun(v2Run, spyVerifier)
  assert.equal(r1.verdict, 'REJECTED')
  assert.equal(r2.verdict, 'SUPPORTED')
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.equal(typeof call.ledgerJSON, 'string')
    assert.equal(typeof call.receiptJSON, 'string')
    const receipt = JSON.parse(call.receiptJSON)
    assert.ok('origin' in receipt && 'requested' in receipt && 'served' in receipt && 'body' in receipt)
  }
  assert.equal(JSON.parse(calls[0].receiptJSON).requested, '2026-current')
  assert.equal(JSON.parse(calls[0].receiptJSON).served, '2024-legacy')
  assert.equal(JSON.parse(calls[1].receiptJSON).requested, '2026-current')
  assert.equal(JSON.parse(calls[1].receiptJSON).served, '2026-current')
})

test('docs/index.html, docs/lab.js, and docs/proof.js preserve CSP, unique #verdict, and zero storage/network calls', () => {
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8')
  const labJs = readFileSync(new URL('../docs/lab.js', import.meta.url), 'utf8')
  const proofJs = readFileSync(new URL('../docs/proof.js', import.meta.url), 'utf8')

  assert.match(html, /connect-src 'none'/)
  assert.equal((html.match(/\bid="verdict"/g) || []).length, 1)
  assert.match(html, /<script defer src="proof\.js"><\/script>/)

  for (const source of [labJs, proofJs]) {
    assert.doesNotMatch(source, /\b(localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|WebSocket)\b/)
    assert.doesNotMatch(source, /document\.cookie/)
  }
})
