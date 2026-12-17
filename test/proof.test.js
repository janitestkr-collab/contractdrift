import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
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

function createLabHarness({ hash = '#verdict', runsOverride = null, randomValue = 0.25 } = {}) {
  class FakeClassList {
    constructor(el) {
      this.el = el
      this.set = new Set()
    }
    syncFromString(str) {
      this.set = new Set(String(str || '').split(/\s+/).filter(Boolean))
    }
    syncToEl() {
      this.el._className = [...this.set].join(' ')
    }
    add(...names) {
      for (const n of names) if (n) this.set.add(n)
      this.syncToEl()
    }
    remove(...names) {
      for (const n of names) this.set.delete(n)
      this.syncToEl()
    }
    toggle(name, force) {
      const want = force === undefined ? !this.set.has(name) : Boolean(force)
      if (want) this.set.add(name)
      else this.set.delete(name)
      this.syncToEl()
      return want
    }
    contains(name) {
      return this.set.has(name)
    }
  }

  class FakeElement {
    constructor(tag, id = '') {
      this.tagName = tag.toUpperCase()
      this.id = id
      this.namespaceURI = 'http://www.w3.org/2000/svg'
      this.children = []
      this.attributes = new Map()
      this.listeners = new Map()
      this._textContent = ''
      this._className = ''
      this.classList = new FakeClassList(this)
      this.value = ''
      this.disabled = false
      this.hidden = false
      this.open = false
      this.scrollTop = 0
    }
    get className() { return this._className }
    set className(val) {
      this._className = String(val || '')
      this.classList.syncFromString(this._className)
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent
      return this._textContent + this.children.map(c => typeof c === 'string' ? c : c.textContent).join('')
    }
    set textContent(val) {
      this.children = []
      this._textContent = String(val ?? '')
    }
    append(...nodes) {
      for (const n of nodes) this.children.push(n)
    }
    prepend(...nodes) {
      for (let i = nodes.length - 1; i >= 0; i--) this.children.unshift(nodes[i])
    }
    replaceChildren(...nodes) {
      this._textContent = ''
      this.children = [...nodes]
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)) }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }
    dispatch(type, event = {}) {
      const fns = this.listeners.get(type) || []
      for (const fn of fns) fn({ currentTarget: this, target: this, ...event })
    }
    click() { this.dispatch('click') }
    scrollIntoView() {}
    showModal() { this.open = true }
    close() { this.open = false }
  }

  const bySelector = new Map()
  const make = (selector, tag = 'div', id = '') => {
    const el = new FakeElement(tag, id)
    bySelector.set(selector, el)
    return el
  }

  const body = new FakeElement('body')
  const traceSpoiler = make('#trace-spoiler', 'details', 'trace-spoiler')
  traceSpoiler.open = true
  const traceSummary = make('#trace-spoiler-summary', 'summary', 'trace-spoiler-summary')
  const turns = make('#turns', 'div', 'turns')
  for (let i = 0; i < 3; i++) turns.append(new FakeElement('button'))
  const comparison = make('#comparison', 'div', 'comparison')
  const reason = make('#reason', 'p', 'reason')
  const allSummary = make('#all summary', 'summary')
  const spans = make('#spans', 'div', 'spans')
  const bookends = make('#bookends', 'div', 'bookends')
  traceSpoiler.append(traceSummary, turns, comparison, reason, allSummary, spans, bookends)

  const verdictSection = make('#verdict', 'section', 'verdict')
  const refuteLedger = make('#refute-ledger', 'button', 'refute-ledger')
  const refuteParent = make('#refute-parent', 'button', 'refute-parent')
  const refuteRestore = make('#refute-restore', 'button', 'refute-restore')
  const swapAb = make('#swap-ab', 'button', 'swap-ab')
  const refuteBanner = make('#refute-banner', 'p', 'refute-banner')
  const abPair = make('#ab-pair', 'div', 'ab-pair')
  const pickA = make('#pick-a', 'button', 'pick-a')
  const pickB = make('#pick-b', 'button', 'pick-b')
  const pickReveal = make('#pick-reveal', 'button', 'pick-reveal')
  const abReveal = make('#ab-reveal', 'div', 'ab-reveal')
  verdictSection.append(refuteLedger, refuteParent, refuteRestore, swapAb, refuteBanner, abPair, pickA, pickB, pickReveal, abReveal)

  const labSection = make('#lab', 'section', 'lab')
  const presets = make('#presets', 'div', 'presets')
  for (let i = 0; i < 4; i++) presets.append(new FakeElement('button'))
  const receipt = make('#receipt', 'textarea', 'receipt')
  const fixture = make('#fixture', 'p', 'fixture')
  const labVerdict = make('#lab-verdict', 'strong', 'lab-verdict')
  const explanation = make('#explanation', 'p', 'explanation')
  const restore = make('#restore', 'button', 'restore')
  const expected = make('#expected', 'pre', 'expected')
  const batch = make('#batch', 'button', 'batch')
  const batchResult = make('#batch-result', 'output', 'batch-result')
  labSection.append(presets, receipt, fixture, labVerdict, explanation, restore, expected, batch, batchResult)

  const sources = make('#sources', 'div', 'sources')
  const dialog = make('dialog', 'dialog')
  dialog.append(
    make('#span-title', 'h2', 'span-title'),
    make('#timing', 'p', 'timing'),
    make('#context', 'p', 'context'),
    make('#attributes', 'pre', 'attributes'),
    make('#evidence', 'pre', 'evidence')
  )
  body.append(traceSpoiler, verdictSection, labSection, sources, dialog)

  const winListeners = new Map()
  const locationObj = { hash }
  const windowObj = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, [])
      winListeners.get(type).push(fn)
    },
    setHash(nextHash) {
      locationObj.hash = nextHash
      for (const fn of (winListeners.get('hashchange') || [])) fn()
    }
  }

  const documentObj = {
    body,
    querySelector(sel) { return bySelector.get(sel) || null },
    createElement(tag) { return new FakeElement(tag) },
    createElementNS(_ns, tag) { return new FakeElement(tag) }
  }

  const fakeMath = Object.create(Math)
  fakeMath.random = () => randomValue

  const context = {
    Math: fakeMath,
    JSON,
    Array,
    Object,
    String,
    Boolean,
    Number,
    Error,
    Promise,
    structuredClone,
    requestAnimationFrame: fn => fn(),
    document: documentObj,
    window: windowObj,
    location: locationObj,
    ContractDrift: globalThis.ContractDrift,
    ContractDriftProof: globalThis.ContractDriftProof,
    reverseRuns: runsOverride || structuredClone(globalThis.reverseRuns),
    mutationCases: () => []
  }
  context.globalThis = context

  const labSource = readFileSync(new URL('../docs/lab.js', import.meta.url), 'utf8')
  vm.runInNewContext(labSource, context)

  function walkElements(root, fn) {
    if (!root || typeof root === 'string') return
    fn(root)
    for (const child of root.children) walkElements(child, fn)
  }

  function collectSubtreeDump(root) {
    const chunks = []
    walkElements(root, el => {
      if (el._textContent) chunks.push(el._textContent)
      if (el.value) chunks.push(el.value)
      for (const [k, v] of el.attributes.entries()) chunks.push(k + '=' + v)
    })
    return chunks.join('\n')
  }

  return {
    el: sel => bySelector.get(sel),
    body,
    window: windowObj,
    location: locationObj,
    walkElements,
    collectSubtreeDump
  }
}

test('missing/empty parent and id pairs at every edge return UNKNOWN (never undefined === undefined)', () => {
  // Exact attack: delete both T3 root.id and T3 verify_schema.parent on both runs
  for (const baseRun of [v1Run, v2Run]) {
    const copy = structuredClone(baseRun)
    const t3Root = copy.turns[2].spans.find(s => s.op === 'gen_ai.invoke_agent')
    const t3Verify = copy.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool')
    delete t3Root.id
    delete t3Verify.parent
    const res = proof.evaluateRun(copy)
    assert.equal(res.verdict, 'UNKNOWN')
    assert.ok(res.reasons.includes('broken-parent-link'))
  }

  // Empty / whitespace IDs must also fail
  const blankIds = structuredClone(v2Run)
  blankIds.turns[2].spans.find(s => s.op === 'gen_ai.invoke_agent').id = '   '
  blankIds.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool').parent = '   '
  assert.equal(proof.evaluateRun(blankIds).verdict, 'UNKNOWN')

  // T2 root.id + probe.parent deleted
  const t2RootProbe = structuredClone(v2Run)
  delete t2RootProbe.turns[1].spans.find(s => s.op === 'gen_ai.invoke_agent').id
  delete t2RootProbe.turns[1].spans.filter(s => s.op === 'gen_ai.execute_tool')[1].parent
  assert.equal(proof.evaluateRun(t2RootProbe).verdict, 'UNKNOWN')

  // T2 probe.id + http.client.parent deleted
  const probeHttp = structuredClone(v2Run)
  delete probeHttp.turns[1].spans.filter(s => s.op === 'gen_ai.execute_tool')[1].id
  delete probeHttp.turns[1].spans.find(s => s.op === 'http.client').parent
  assert.equal(proof.evaluateRun(probeHttp).verdict, 'UNKNOWN')

  // T2 http.client.id + http.server.parent deleted
  const clientServer = structuredClone(v2Run)
  delete clientServer.turns[1].spans.find(s => s.op === 'http.client').id
  delete clientServer.turns[1].spans.find(s => s.op === 'http.server').parent
  assert.equal(proof.evaluateRun(clientServer).verdict, 'UNKNOWN')

  // T2 http.server.id + serialize.parent deleted
  const serverSerialize = structuredClone(v2Run)
  delete serverSerialize.turns[1].spans.find(s => s.op === 'http.server').id
  delete serverSerialize.turns[1].spans.find(s => s.op === 'serialize').parent
  assert.equal(proof.evaluateRun(serverSerialize).verdict, 'UNKNOWN')

  // T2 serialize.id deleted
  const serializeId = structuredClone(v2Run)
  delete serializeId.turns[1].spans.find(s => s.op === 'serialize').id
  assert.equal(proof.evaluateRun(serializeId).verdict, 'UNKNOWN')

  // T1 root.id + probe.parent deleted on v1 reuse
  const t1RootProbe = structuredClone(v1Run)
  delete t1RootProbe.turns[0].spans.find(s => s.op === 'gen_ai.invoke_agent').id
  delete t1RootProbe.turns[0].spans.filter(s => s.op === 'gen_ai.execute_tool')[1].parent
  assert.equal(proof.evaluateRun(t1RootProbe).verdict, 'UNKNOWN')
})

test('T3 verify_schema span origin and conversation must bind to T3 and T2 before verification', () => {
  for (const baseRun of [v1Run, v2Run]) {
    let calls = 0
    const spy = {
      verifyReceipt(a, b) {
        calls++
        return globalThis.ContractDrift.verifyReceipt(a, b)
      }
    }

    // Mutate only T3 verify_schema span.origin
    const badSpanOrigin = structuredClone(baseRun)
    badSpanOrigin.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool').origin = '00000000-0000-0000-0000-000000000000'
    const rOrigin = proof.evaluateRun(badSpanOrigin, spy)
    assert.equal(rOrigin.verdict, 'UNKNOWN')
    assert.ok(rOrigin.reasons.includes('citation-mismatch'))

    // Delete only T3 verify_schema span.origin
    const missingSpanOrigin = structuredClone(baseRun)
    delete missingSpanOrigin.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool').origin
    const rMissingOrigin = proof.evaluateRun(missingSpanOrigin, spy)
    assert.equal(rMissingOrigin.verdict, 'UNKNOWN')
    assert.ok(rMissingOrigin.reasons.includes('citation-mismatch'))

    // Delete only T3 verify_schema span.conversation
    const missingSpanConv = structuredClone(baseRun)
    delete missingSpanConv.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool').conversation
    const rMissingConv = proof.evaluateRun(missingSpanConv, spy)
    assert.equal(rMissingConv.verdict, 'UNKNOWN')
    assert.ok(rMissingConv.reasons.includes('broken-conversation-link'))

    // Mutate only T3 verify_schema span.conversation
    const badSpanConv = structuredClone(baseRun)
    badSpanConv.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool').conversation = '11111111-1111-1111-1111-111111111111'
    const rBadConv = proof.evaluateRun(badSpanConv, spy)
    assert.equal(rBadConv.verdict, 'UNKNOWN')
    assert.ok(rBadConv.reasons.includes('broken-conversation-link'))

    // Verification must not run when citation binding fails
    assert.equal(calls, 0)
  }
})

test('duplicate ledger origin, unmatched ledger trace, and missing T1.origin return UNKNOWN', () => {
  // Conflicting duplicate ledger row for v2 Turn 2 origin
  const dupLedger = structuredClone(v2Run)
  dupLedger.ledger.push({
    origin: dupLedger.turns[1].origin,
    version: '2024-legacy',
    body: { duration_ms: 99999 },
    trace: dupLedger.turns[1].trace
  })
  const rDup = proof.evaluateRun(dupLedger)
  assert.equal(rDup.verdict, 'UNKNOWN')
  assert.ok(rDup.reasons.includes('duplicate-ledger-origin'))

  // Unmatched ledger trace on v2
  const badTrace = structuredClone(v2Run)
  badTrace.ledger[1].trace = 'ffffffffffffffffffffffffffffffff'
  const rBadTrace = proof.evaluateRun(badTrace)
  assert.equal(rBadTrace.verdict, 'UNKNOWN')
  assert.ok(rBadTrace.reasons.includes('untraced-origin'))

  // Deleted ledger trace on v2 (must not silently fall back)
  const missingTrace = structuredClone(v2Run)
  delete missingTrace.ledger[1].trace
  const rMissingTrace = proof.evaluateRun(missingTrace)
  assert.equal(rMissingTrace.verdict, 'UNKNOWN')
  assert.ok(rMissingTrace.reasons.includes('untraced-origin'))

  // Removed T1.origin on v1 must not attribute reuse to T1
  const missingT1Origin = structuredClone(v1Run)
  delete missingT1Origin.turns[0].origin
  const rMissingT1 = proof.evaluateRun(missingT1Origin)
  assert.equal(rMissingT1.verdict, 'UNKNOWN')
  assert.equal(rMissingT1.reusedFromTurn, null)
  assert.equal(rMissingT1.originTurn, null)
  assert.ok(rMissingT1.reasons.includes('untraced-origin'))

  // Mismatched T1.origin on v1 must not attribute reuse to T1
  const mismatchedT1Origin = structuredClone(v1Run)
  mismatchedT1Origin.turns[0].origin = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const rMismatchedT1 = proof.evaluateRun(mismatchedT1Origin)
  assert.equal(rMismatchedT1.verdict, 'UNKNOWN')
  assert.equal(rMismatchedT1.reusedFromTurn, null)
  assert.ok(rMismatchedT1.reasons.includes('untraced-origin'))
})

test('full-page pre-reveal blindness on #verdict hides walkthrough DOM and uses synthetic presets until reveal', () => {
  // Static HTML must not leak captured origin or trace IDs
  const html = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8')
  for (const token of ['445d5a0d', 'd8f8bf00', 'e45742b8', '93d17a00', '762e7cd6']) {
    assert.ok(!html.includes(token), 'docs/index.html must not contain captured token ' + token)
  }

  const h = createLabHarness({ hash: '#verdict', randomValue: 0.25 })

  // Pre-reveal checks: walkthrough DOM is empty & closed
  assert.equal(h.el('#trace-spoiler').open, false)
  assert.equal(h.el('#comparison').children.length, 0)
  assert.equal(h.el('#spans').children.length, 0)
  assert.equal(h.el('#bookends').children.length, 0)

  // Non-candidate DOM (trace walkthrough, mutation lab, reveal panel, sources) must contain zero captured IDs or v1/v2 trace mappings
  const nonCandidateDumps = [
    h.collectSubtreeDump(h.el('#trace-spoiler')),
    h.collectSubtreeDump(h.el('#lab')),
    h.collectSubtreeDump(h.el('#ab-reveal')),
    h.collectSubtreeDump(h.el('#sources'))
  ].join('\n')
  for (const token of ['445d5a0d', 'd8f8bf00', 'e45742b8', '93d17a00', '762e7cd6', 'Captured v2', 'Captured v1', 'Inspect v1', 'Inspect v2']) {
    assert.ok(!nonCandidateDumps.includes(token), 'pre-reveal non-candidate DOM leaked: ' + token)
  }

  // Candidate subtree must not contain v1 or v2 labels before reveal
  const pairDump = h.collectSubtreeDump(h.el('#ab-pair'))
  assert.doesNotMatch(pairDump, /\bv[12]\b/i)

  // Clicking every preset button before reveal must stay synthetic
  for (const btn of h.el('#presets').children) {
    btn.click()
    const labDump = h.collectSubtreeDump(h.el('#lab'))
    for (const token of ['445d5a0d', 'd8f8bf00', 'Captured v2', 'Captured v1']) {
      assert.ok(!labDump.includes(token), 'pre-reveal preset click leaked: ' + token)
    }
  }

  // Manually toggling #trace-spoiler open before reveal still must not render v1/v2 walkthrough
  h.el('#trace-spoiler').open = true
  h.el('#trace-spoiler').dispatch('toggle')
  assert.equal(h.el('#comparison').children.length, 0)
  assert.equal(h.el('#spans').children.length, 0)
  assert.equal(h.el('#bookends').children.length, 0)

  // After reveal, walkthrough renders and captured v2 preset unlocks
  h.el('#presets').children[0].click()
  h.el('#pick-reveal').click()
  assert.ok(h.el('#comparison').children.length > 0)
  assert.ok(h.el('#spans').children.length > 0)
  assert.ok(h.el('#bookends').children.length > 0)
  assert.ok(h.el('#fixture').textContent.includes('Captured v2 receipt'))
  assert.ok(h.el('#receipt').value.includes('445d5a0d'))

  // Resetting selection on #verdict re-locks blindness
  let resetBtn = null
  h.walkElements(h.el('#ab-reveal'), el => {
    if (el.tagName === 'BUTTON' && el.textContent === 'Reset selection') resetBtn = el
  })
  assert.ok(resetBtn)
  resetBtn.click()
  assert.equal(h.el('#trace-spoiler').open, false)
  assert.equal(h.el('#comparison').children.length, 0)
  assert.ok(!h.collectSubtreeDump(h.el('#lab')).includes('445d5a0d'))

  // Navigating to #trace unlocks walkthrough and captured preset without reveal
  h.window.setHash('#trace')
  assert.equal(h.el('#trace-spoiler').open, true)
  assert.ok(h.el('#comparison').children.length > 0)
  assert.ok(h.el('#receipt').value.includes('445d5a0d'))
})

test('never grade UNKNOWN picks (masked or unmasked evidence failure) as Correct or Incorrect', () => {
  // randomValue 0.25 -> abState.order = [0, 1] -> Candidate A is v1, Candidate B is v2
  const h = createLabHarness({ hash: '#verdict', randomValue: 0.25 })

  // Hide Ledger, then pick v2 (Candidate B)
  h.el('#refute-ledger').click()
  h.el('#pick-b').click()
  const maskedReveal = h.collectSubtreeDump(h.el('#ab-reveal'))
  assert.ok(maskedReveal.includes('UNKNOWN — Inconclusive (restore evidence or check unmasked failure)'))
  assert.doesNotMatch(maskedReveal, /\b(Correct|Incorrect)\b/)

  // Break Parent Link instead, still inconclusive
  h.el('#refute-ledger').click()
  h.el('#refute-parent').click()
  const parentReveal = h.collectSubtreeDump(h.el('#ab-reveal'))
  assert.ok(parentReveal.includes('UNKNOWN — Inconclusive (restore evidence or check unmasked failure)'))
  assert.doesNotMatch(parentReveal, /\b(Correct|Incorrect)\b/)

  // Restore -> now conclusive and graded
  h.el('#refute-restore').click()
  const restoredReveal = h.collectSubtreeDump(h.el('#ab-reveal'))
  assert.ok(restoredReveal.includes('Correct — you shipped v2'))

  // Unmasked evidence failure (duplicate ledger row on v2)
  const brokenRuns = structuredClone(globalThis.reverseRuns)
  brokenRuns[1].ledger.push({
    origin: brokenRuns[1].turns[1].origin,
    version: '2024-legacy',
    body: { duration_ms: 99999 },
    trace: brokenRuns[1].turns[1].trace
  })
  const hUnmasked = createLabHarness({ hash: '#verdict', runsOverride: brokenRuns, randomValue: 0.25 })
  assert.equal(hUnmasked.el('#refute-banner').hidden, false)
  assert.ok(hUnmasked.el('#refute-banner').textContent.includes('UNKNOWN — Inconclusive'))
  assert.ok(hUnmasked.collectSubtreeDump(hUnmasked.el('#ab-pair')).includes('PASS · verdict UNKNOWN'))

  hUnmasked.el('#pick-b').click()
  const unmaskedPair = hUnmasked.collectSubtreeDump(hUnmasked.el('#ab-pair'))
  const unmaskedReveal = hUnmasked.collectSubtreeDump(hUnmasked.el('#ab-reveal'))
  assert.ok(unmaskedPair.includes('UNKNOWN · duplicate-ledger-origin'))
  assert.ok(!unmaskedPair.includes('REJECTED · null'))
  assert.ok(unmaskedReveal.includes('UNKNOWN — Inconclusive (restore evidence or check unmasked failure)'))
  assert.doesNotMatch(unmaskedReveal, /\b(Correct|Incorrect)\b/)
})

test('locked #verdict uses consistent opaque aliases across cards, ledger, and dialog, and Reset clears dialog', () => {
  const realHexTokens = [
    '445d5a0d', 'd8f8bf00', 'e45742b8',
    '762e7cd6', '93d17a00', 'ba2b084b', 'e5d83e9c', '635c835a', 'c77e3fca',
    '6e5f5e69', 'a96e4b68',
    'af723853', 'afa4ef66', '9f7178e7', '8864e71a'
  ]

  // randomValue 0.25 -> order = [0, 1] -> Candidate A = v1, Candidate B = v2
  const h = createLabHarness({ hash: '#verdict', randomValue: 0.25 })

  // Full page DOM while locked must contain zero real origin/trace/conversation/span hex IDs
  const initialBodyDump = h.collectSubtreeDump(h.body)
  for (const token of realHexTokens) {
    assert.ok(!initialBodyDump.includes(token), 'locked DOM leaked real hex ID: ' + token)
  }

  // Opaque aliases preserve citation-to-ledger matching
  const cards = h.el('#ab-pair').children
  assert.equal(cards.length, 2)
  const cardADump = h.collectSubtreeDump(cards[0])
  const cardBDump = h.collectSubtreeDump(cards[1])
  assert.ok(cardADump.includes('trace-a (7 spans)'))
  assert.ok(cardADump.includes('origin origin-1 (conv conv-a)'))
  assert.ok(cardADump.includes('Origin: origin-1'))
  assert.ok(cardADump.includes('Turn 1 trace trace-a-t1'))
  assert.ok(cardBDump.includes('trace-b (10 spans)'))
  assert.ok(cardBDump.includes('origin origin-3 (conv conv-b)'))
  assert.ok(cardBDump.includes('origin-2 (2024-legacy)'))
  assert.ok(cardBDump.includes('Origin: origin-3'))
  assert.ok(cardBDump.includes('Turn 2 trace trace-b'))

  // Inspecting a candidate span while locked must also use opaque aliases and leak zero hex IDs
  let candidateBProbeBtn = null
  h.walkElements(cards[1], el => {
    if (!candidateBProbeBtn && el.tagName === 'BUTTON' && el.getAttribute('aria-label')?.includes('probe_endpoint')) {
      candidateBProbeBtn = el
    }
  })
  assert.ok(candidateBProbeBtn)
  candidateBProbeBtn.click()
  assert.equal(h.el('dialog').open, true)
  const lockedDialogDump = h.collectSubtreeDump(h.el('dialog'))
  assert.ok(lockedDialogDump.includes('Candidate B / probe_endpoint'))
  assert.ok(lockedDialogDump.includes('origin-3'))
  assert.ok(lockedDialogDump.includes('trace-b'))
  assert.ok(lockedDialogDump.includes('conv-b'))
  assert.ok(lockedDialogDump.includes('span-b-'))
  for (const token of realHexTokens) {
    assert.ok(!lockedDialogDump.includes(token), 'locked dialog leaked real hex ID: ' + token)
  }
  h.el('dialog').close()

  // Swapping A/B re-keys aliases by blinded order and clears stale dialog
  h.el('#swap-ab').click()
  assert.equal(h.el('#span-title').textContent, '')
  assert.equal(h.el('#attributes').textContent, '')
  const swappedCardADump = h.collectSubtreeDump(h.el('#ab-pair').children[0])
  assert.ok(swappedCardADump.includes('trace-a (10 spans)'))
  assert.ok(swappedCardADump.includes('Origin: origin-2'))
  const swappedBodyDump = h.collectSubtreeDump(h.body)
  for (const token of realHexTokens) {
    assert.ok(!swappedBodyDump.includes(token), 'swapped locked DOM leaked real hex ID: ' + token)
  }

  // Reveal restores real IDs; inspecting v2 probe populates dialog with v2 and 762e7cd6
  h.el('#pick-reveal').click()
  const revealedPairDump = h.collectSubtreeDump(h.el('#ab-pair'))
  assert.ok(revealedPairDump.includes('445d5a0d'))
  assert.ok(revealedPairDump.includes('d8f8bf00'))
  assert.ok(revealedPairDump.includes('762e7cd6'))
  assert.ok(revealedPairDump.includes('93d17a00'))

  let v2ProbeBtn = null
  h.walkElements(h.el('#ab-pair').children[0], el => {
    if (!v2ProbeBtn && el.tagName === 'BUTTON' && el.getAttribute('aria-label')?.includes('Inspect v2 probe_endpoint')) {
      v2ProbeBtn = el
    }
  })
  assert.ok(v2ProbeBtn)
  v2ProbeBtn.click()
  assert.ok(h.el('#span-title').textContent.includes('v2 / probe_endpoint'))
  assert.ok(h.el('#attributes').textContent.includes('762e7cd6'))
  assert.ok(h.el('#evidence').textContent.includes('445d5a0d'))
  h.el('dialog').close()

  // Reset re-locks blindness AND clears inspection dialog contents completely
  let resetBtn = null
  h.walkElements(h.el('#ab-reveal'), el => {
    if (el.tagName === 'BUTTON' && el.textContent === 'Reset selection') resetBtn = el
  })
  assert.ok(resetBtn)
  resetBtn.click()

  assert.equal(h.el('dialog').open, false)
  assert.equal(h.el('#span-title').textContent, '')
  assert.equal(h.el('#timing').textContent, '')
  assert.equal(h.el('#context').textContent, '')
  assert.equal(h.el('#attributes').textContent, '')
  assert.equal(h.el('#evidence').textContent, '')

  const postResetBodyDump = h.collectSubtreeDump(h.body)
  assert.doesNotMatch(h.collectSubtreeDump(h.el('dialog')), /\bv[12]\b/i)
  for (const token of realHexTokens) {
    assert.ok(!postResetBodyDump.includes(token), 'post-reset locked DOM leaked real hex ID: ' + token)
  }
})

test('rejects self-loop spans, cycles, duplicate span IDs, and ambiguous tool/root/HTTP bindings as UNKNOWN', () => {
  // 1. Self-loop sharing root ID on T3 verify_schema (both v1 and v2)
  for (const baseRun of [v1Run, v2Run]) {
    const selfLoopRoot = structuredClone(baseRun)
    const t3Verify = selfLoopRoot.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool')
    t3Verify.id = t3Verify.parent
    const res = proof.evaluateRun(selfLoopRoot)
    assert.equal(res.verdict, 'UNKNOWN')
    assert.ok(res.reasons.includes('duplicate-span-id'))
    assert.ok(res.reasons.includes('span-cycle'))
    assert.ok(res.reasons.includes('broken-parent-link'))
  }

  // 2. Pure self-loop with fresh span ID
  const pureSelfLoop = structuredClone(v2Run)
  const v2T3Verify = pureSelfLoop.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool')
  v2T3Verify.id = 'selfloop00000001'
  v2T3Verify.parent = 'selfloop00000001'
  const resPure = proof.evaluateRun(pureSelfLoop)
  assert.equal(resPure.verdict, 'UNKNOWN')
  assert.ok(resPure.reasons.includes('span-cycle'))

  // 3. Multi-hop cycle between two non-tool chat spans
  const twoCycle = structuredClone(v2Run)
  const chats = twoCycle.turns[1].spans.filter(s => s.op === 'gen_ai.chat')
  chats[0].parent = chats[1].id
  chats[1].parent = chats[0].id
  const resCycle = proof.evaluateRun(twoCycle)
  assert.equal(resCycle.verdict, 'UNKNOWN')
  assert.ok(resCycle.reasons.includes('span-cycle'))

  // 4. Appended duplicate verify_schema span with SAME ID and conflicting origin (both v1 and v2)
  for (const baseRun of [v1Run, v2Run]) {
    const dupVerifySameId = structuredClone(baseRun)
    const origVerify = dupVerifySameId.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool')
    dupVerifySameId.turns[2].spans.push({
      ...structuredClone(origVerify),
      origin: 'ffffffff-ffff-ffff-ffff-ffffffffffff'
    })
    const res = proof.evaluateRun(dupVerifySameId)
    assert.equal(res.verdict, 'UNKNOWN')
    assert.ok(res.reasons.includes('duplicate-span-id'))
    assert.ok(res.reasons.includes('ambiguous-span-binding'))
  }

  // 5. Appended second verify_schema span with DISTINCT ID and conflicting origin
  const extraVerifyDistinctId = structuredClone(v2Run)
  const origV2Verify = extraVerifyDistinctId.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool')
  extraVerifyDistinctId.turns[2].spans.push({
    ...structuredClone(origV2Verify),
    id: 'extra00000000001',
    origin: 'ffffffff-ffff-ffff-ffff-ffffffffffff'
  })
  const resExtraVerify = proof.evaluateRun(extraVerifyDistinctId)
  assert.equal(resExtraVerify.verdict, 'UNKNOWN')
  assert.ok(resExtraVerify.reasons.includes('ambiguous-span-binding'))

  // 6. Ambiguous duplicate http.client span linked to probe_endpoint
  const dupHttp = structuredClone(v2Run)
  const origHttp = dupHttp.turns[1].spans.find(s => s.op === 'http.client')
  dupHttp.turns[1].spans.push({
    ...structuredClone(origHttp),
    id: 'extrahttp0000001'
  })
  const resDupHttp = proof.evaluateRun(dupHttp)
  assert.equal(resDupHttp.verdict, 'UNKNOWN')
  assert.ok(resDupHttp.reasons.includes('ambiguous-span-binding'))

  // 7. Ambiguous duplicate root span
  const dupRoot = structuredClone(v2Run)
  const origRoot = dupRoot.turns[1].spans.find(s => s.op === 'gen_ai.invoke_agent')
  dupRoot.turns[1].spans.push({
    ...structuredClone(origRoot),
    id: 'extraroot0000001'
  })
  const resDupRoot = proof.evaluateRun(dupRoot)
  assert.equal(resDupRoot.verdict, 'UNKNOWN')
  assert.ok(resDupRoot.reasons.includes('ambiguous-span-binding'))
})

test('rejects T3 cited receipt mismatched against T2 payload or served version as UNKNOWN', () => {
  let verifierCalls = 0
  const spy = {
    verifyReceipt(a, b) {
      verifierCalls++
      return globalThis.ContractDrift.verifyReceipt(a, b)
    }
  }

  // Altered v2 T3.body.duration_ms (999 vs 12500)
  const alteredBody = structuredClone(v2Run)
  alteredBody.turns[2].body.duration_ms = 999
  const rBody = proof.evaluateRun(alteredBody, spy)
  assert.equal(rBody.verdict, 'UNKNOWN')
  assert.ok(rBody.reasons.includes('citation-mismatch'))

  // Altered v2 T3.served ("other" vs "2026-current")
  const alteredServed = structuredClone(v2Run)
  alteredServed.turns[2].served = 'other'
  const rServed = proof.evaluateRun(alteredServed, spy)
  assert.equal(rServed.verdict, 'UNKNOWN')
  assert.ok(rServed.reasons.includes('citation-mismatch'))

  // Altered v2 T3.version
  const alteredVersion = structuredClone(v2Run)
  alteredVersion.turns[2].version = '2024-legacy'
  const rVersion = proof.evaluateRun(alteredVersion, spy)
  assert.equal(rVersion.verdict, 'UNKNOWN')
  assert.ok(rVersion.reasons.includes('citation-mismatch'))

  // Missing T3.body
  const missingBody = structuredClone(v2Run)
  delete missingBody.turns[2].body
  const rMissingBody = proof.evaluateRun(missingBody, spy)
  assert.equal(rMissingBody.verdict, 'UNKNOWN')
  assert.ok(rMissingBody.reasons.includes('citation-mismatch'))

  // Altered v1 T3.body.duration_s
  const alteredV1 = structuredClone(v1Run)
  alteredV1.turns[2].body.duration_s = 99.9
  const rV1 = proof.evaluateRun(alteredV1, spy)
  assert.equal(rV1.verdict, 'UNKNOWN')
  assert.ok(rV1.reasons.includes('citation-mismatch'))

  // None of the mismatched citations may invoke verifyReceipt
  assert.equal(verifierCalls, 0)

  // Equivalent T3.body with reordered keys remains valid via canonical comparison
  const reorderedKeys = structuredClone(v1Run)
  reorderedKeys.turns[2].body = { duration_s: 12.5, duration_ms: 12500 }
  const rReordered = proof.evaluateRun(reorderedKeys)
  assert.equal(rReordered.verdict, 'REJECTED')
  assert.equal(rReordered.rootCause, 'stale-cache-reuse')
})

test('rejects contradictory T2 cache hit vs downstream spans as UNKNOWN and renders reveal from verified hit state', () => {
  // Flip only v2 T2.hit to true while 3 downstream spans exist
  const v2FlippedHit = structuredClone(v2Run)
  v2FlippedHit.turns[1].hit = true
  const rFlipped = proof.evaluateRun(v2FlippedHit)
  assert.equal(rFlipped.verdict, 'UNKNOWN')
  assert.ok(rFlipped.reasons.includes('contradictory-cache-evidence'))

  // Flip v2 T2.hit AND T2 span hit attributes to true while 3 downstream spans still exist
  const v2AllFlipped = structuredClone(v2Run)
  v2AllFlipped.turns[1].hit = true
  for (const s of v2AllFlipped.turns[1].spans) {
    if ('hit' in s) s.hit = true
  }
  const rAllFlipped = proof.evaluateRun(v2AllFlipped)
  assert.equal(rAllFlipped.verdict, 'UNKNOWN')
  assert.ok(rAllFlipped.reasons.includes('contradictory-cache-evidence'))

  // Flip v1 T2.hit to false while 0 downstream spans exist
  const v1FlippedMiss = structuredClone(v1Run)
  v1FlippedMiss.turns[1].hit = false
  const rV1Miss = proof.evaluateRun(v1FlippedMiss)
  assert.equal(rV1Miss.verdict, 'UNKNOWN')
  assert.ok(rV1Miss.reasons.includes('contradictory-cache-evidence'))

  // Same-version hit claiming hit: false with 0 downstream spans must also return UNKNOWN
  const sameBadHit = buildSameVersionHitRun()
  sameBadHit.turns[1].hit = false
  const rSameBad = proof.evaluateRun(sameBadHit)
  assert.equal(rSameBad.verdict, 'UNKNOWN')
  assert.ok(rSameBad.reasons.includes('contradictory-cache-evidence'))

  // Missing T2.hit must return UNKNOWN with null hit (not coerced to false)
  const missingHit = structuredClone(v2Run)
  delete missingHit.turns[1].hit
  const rMissingHit = proof.evaluateRun(missingHit)
  assert.equal(rMissingHit.verdict, 'UNKNOWN')
  assert.equal(rMissingHit.hit, null)
  assert.ok(rMissingHit.reasons.includes('contradictory-cache-evidence'))

  // Reveal panel renders verified hit state (never hardcodes "miss" for SUPPORTED same-version cache hit)
  const hSame = createLabHarness({
    hash: '#verdict',
    runsOverride: [structuredClone(v1Run), buildSameVersionHitRun()],
    randomValue: 0.25
  })
  hSame.el('#pick-reveal').click()
  const sameRevealText = hSame.collectSubtreeDump(hSame.el('#ab-reveal'))
  assert.ok(sameRevealText.includes('SUPPORTED'))
  assert.ok(sameRevealText.includes('cache hit, 0 linked child spans'))
  assert.ok(!sameRevealText.includes(', miss,'))
  assert.ok(!sameRevealText.includes('cache miss'))

  // Reveal panel refuses to grade or claim "miss" when v2 T2.hit is flipped to true
  const hContradictory = createLabHarness({
    hash: '#verdict',
    runsOverride: [structuredClone(v1Run), v2FlippedHit],
    randomValue: 0.25
  })
  hContradictory.el('#pick-b').click()
  const badRevealText = hContradictory.collectSubtreeDump(hContradictory.el('#ab-reveal'))
  assert.ok(badRevealText.includes('UNKNOWN — Inconclusive'))
  assert.ok(badRevealText.includes('contradictory-cache-evidence'))
  assert.doesNotMatch(badRevealText, /\b(Correct|Incorrect)\b/)
  assert.ok(!badRevealText.includes('cache miss'))
})

test('malformed ledger rows return UNKNOWN (never REJECTED) without invoking verifyReceipt', () => {
  let verifierCalls = 0
  const spy = {
    verifyReceipt(a, b) {
      verifierCalls++
      return globalThis.ContractDrift.verifyReceipt(a, b)
    }
  }

  const malformedMutations = [
    run => { run.ledger[1].version = null },
    run => { delete run.ledger[1].version },
    run => { run.ledger[1].version = '   ' },
    run => { run.ledger[1].version = 2026 },
    run => { run.ledger[1].body = null },
    run => { delete run.ledger[1].body },
    run => { run.ledger[1].body = 'not-an-object' },
    run => { run.ledger[1].body = [12500] },
    run => { run.ledger[0].version = null }
  ]

  for (const mutate of malformedMutations) {
    const copy = structuredClone(v2Run)
    mutate(copy)
    const res = proof.evaluateRun(copy, spy)
    assert.equal(res.verdict, 'UNKNOWN')
    assert.equal(res.rootCause, 'unknown')
    assert.ok(res.reasons.includes('malformed-ledger-row'))
  }
  assert.equal(verifierCalls, 0)

  // Even if a custom verifier returns a non-drift schema error code, never downgrade to REJECTED
  const badSchemaVerifier = {
    verifyReceipt() {
      return { ok: false, code: 'invalid-version', path: '/version', detail: '' }
    }
  }
  const resCustom = proof.evaluateRun(structuredClone(v2Run), badSchemaVerifier)
  assert.equal(resCustom.verdict, 'UNKNOWN')
  assert.ok(resCustom.reasons.includes('invalid-version'))
})

test('#verdict grades only 1 SUPPORTED + 1 REJECTED pairs and derives picked revision/trace dynamically', () => {
  // 1. v2 ledger version = null -> UNKNOWN + ungraded
  const nullVersionRuns = structuredClone(globalThis.reverseRuns)
  nullVersionRuns[1].ledger[1].version = null
  const hNull = createLabHarness({ hash: '#verdict', runsOverride: nullVersionRuns, randomValue: 0.25 })
  hNull.el('#pick-b').click()
  const nullReveal = hNull.collectSubtreeDump(hNull.el('#ab-reveal'))
  assert.ok(nullReveal.includes('UNKNOWN — Inconclusive'))
  assert.ok(nullReveal.includes('malformed-ledger-row'))
  assert.doesNotMatch(nullReveal, /\b(Correct|Incorrect)\b/)
  assert.ok(!nullReveal.includes('you shipped v1'))

  // 2. v2 ledger body.duration_ms = 999 -> UNKNOWN (body-drift) + ungraded, even when paired with valid v1 same-version hit
  const bodyDriftRuns = structuredClone(globalThis.reverseRuns)
  bodyDriftRuns[1].ledger[1].body.duration_ms = 999
  const pairDrift = proof.evaluatePair(bodyDriftRuns)
  assert.equal(pairDrift.supportedCount, 0)
  assert.equal(pairDrift.rejectedCount, 1)
  assert.equal(pairDrift.unknownCount, 1)
  assert.equal(pairDrift.supportedSlot, null)
  assert.equal(pairDrift.rejectedSlot, 'A')
  assert.equal(pairDrift.slots[1].proof.verdict, 'UNKNOWN')
  assert.ok(pairDrift.slots[1].proof.reasons.includes('body-drift'))

  const driftVsSameHit = [buildSameVersionHitRun(), structuredClone(bodyDriftRuns[1])]
  const hDriftVsHit = createLabHarness({ hash: '#verdict', runsOverride: driftVsSameHit, randomValue: 0.25 })
  hDriftVsHit.el('#pick-b').click()
  const driftVsHitReveal = hDriftVsHit.collectSubtreeDump(hDriftVsHit.el('#ab-reveal'))
  assert.ok(driftVsHitReveal.includes('UNKNOWN — Inconclusive'))
  assert.ok(driftVsHitReveal.includes('body-drift'))
  assert.doesNotMatch(driftVsHitReveal, /\b(Correct|Incorrect)\b/)

  // 2b. Genuine two REJECTED proofs (v2 server-version-mismatch) -> ungraded, dynamically identifies v2 in both orders
  const versionMismatchV2 = structuredClone(v2Run)
  versionMismatchV2.ledger[1].version = '2024-legacy'
  versionMismatchV2.turns[1].served = '2024-legacy'
  versionMismatchV2.turns[2].served = '2024-legacy'
  const twoRejectedRuns = [structuredClone(v1Run), versionMismatchV2]
  const pairTwoRej = proof.evaluatePair(twoRejectedRuns)
  assert.equal(pairTwoRej.supportedCount, 0)
  assert.equal(pairTwoRej.rejectedCount, 2)
  assert.equal(pairTwoRej.slots[1].proof.verdict, 'REJECTED')
  assert.equal(pairTwoRej.slots[1].proof.rootCause, 'server-version-mismatch')

  for (const { randomValue, v2PickSelector, v2Label } of [
    { randomValue: 0.25, v2PickSelector: '#pick-b', v2Label: 'Candidate B' },
    { randomValue: 0.75, v2PickSelector: '#pick-a', v2Label: 'Candidate A' }
  ]) {
    const hTwoRejected = createLabHarness({ hash: '#verdict', runsOverride: structuredClone(twoRejectedRuns), randomValue })
    assert.equal(hTwoRejected.el('#refute-banner').hidden, false)
    assert.ok(hTwoRejected.el('#refute-banner').textContent.includes('Not graded — requires one SUPPORTED and one REJECTED proof'))
    hTwoRejected.el(v2PickSelector).click()
    const revealText = hTwoRejected.collectSubtreeDump(hTwoRejected.el('#ab-reveal'))
    assert.ok(revealText.includes('Not graded — requires one SUPPORTED and one REJECTED proof'))
    assert.ok(revealText.includes(v2Label + ' · v2 (Trace 762e7cd6) (REJECTED)'))
    assert.ok(!revealText.includes('you shipped v1'))
    assert.doesNotMatch(revealText, /\b(Correct|Incorrect)\b/)
  }

  // 3. Two SUPPORTED proofs -> also ungraded
  const twoSupportedRuns = [buildSameVersionHitRun(), structuredClone(v2Run)]
  const hTwoSupported = createLabHarness({ hash: '#verdict', runsOverride: twoSupportedRuns, randomValue: 0.25 })
  hTwoSupported.el('#pick-a').click()
  const twoSuppReveal = hTwoSupported.collectSubtreeDump(hTwoSupported.el('#ab-reveal'))
  assert.ok(twoSuppReveal.includes('Not graded — requires one SUPPORTED and one REJECTED proof'))
  assert.ok(twoSuppReveal.includes('Candidate A · v1 (Trace 93d17a00) (SUPPORTED)'))
  assert.doesNotMatch(twoSuppReveal, /\b(Correct|Incorrect)\b/)

  // 4. Inverted gradable pair (v1 SUPPORTED, v2 REJECTED) derives picked revision/trace dynamically (never hardcodes v1/v2)
  const invertedGradableRuns = [buildSameVersionHitRun(), structuredClone(versionMismatchV2)]
  const hPickRejectedV2 = createLabHarness({ hash: '#verdict', runsOverride: structuredClone(invertedGradableRuns), randomValue: 0.25 })
  hPickRejectedV2.el('#pick-b').click()
  const rejV2Text = hPickRejectedV2.collectSubtreeDump(hPickRejectedV2.el('#ab-reveal'))
  assert.ok(rejV2Text.includes('Incorrect — you shipped v2 (Trace 762e7cd6), whose receipt failed verification (version-drift).'))
  assert.ok(!rejV2Text.includes('you shipped v1'))

  const hPickSupportedV1 = createLabHarness({ hash: '#verdict', runsOverride: structuredClone(invertedGradableRuns), randomValue: 0.25 })
  hPickSupportedV1.el('#pick-a').click()
  const suppV1Text = hPickSupportedV1.collectSubtreeDump(hPickSupportedV1.el('#ab-reveal'))
  assert.ok(suppV1Text.includes('Correct — you shipped v1 (Trace 93d17a00) and rejected v2 (Trace 762e7cd6).'))
})

test('T3.hit and T3 root/verify_schema hit flags must match T2.hit or return UNKNOWN', () => {
  for (const baseRun of [v1Run, v2Run]) {
    let verifierCalls = 0
    const spy = {
      verifyReceipt(a, b) {
        verifierCalls++
        return globalThis.ContractDrift.verifyReceipt(a, b)
      }
    }

    // Invert T3.hit alone
    const t3Only = structuredClone(baseRun)
    t3Only.turns[2].hit = !t3Only.turns[2].hit
    const rT3Only = proof.evaluateRun(t3Only, spy)
    assert.equal(rT3Only.verdict, 'UNKNOWN')
    assert.ok(rT3Only.reasons.includes('contradictory-cache-evidence'))

    // Invert T3.hit together with T3 root and verify_schema hit flags
    const t3All = structuredClone(baseRun)
    const flipped = !t3All.turns[2].hit
    t3All.turns[2].hit = flipped
    for (const s of t3All.turns[2].spans) {
      if ('hit' in s) s.hit = flipped
    }
    const rT3All = proof.evaluateRun(t3All, spy)
    assert.equal(rT3All.verdict, 'UNKNOWN')
    assert.ok(rT3All.reasons.includes('contradictory-cache-evidence'))

    // Invert only T3 root span hit
    const t3RootOnly = structuredClone(baseRun)
    const t3Root = t3RootOnly.turns[2].spans.find(s => s.op === 'gen_ai.invoke_agent')
    t3Root.hit = !t3Root.hit
    const rRootOnly = proof.evaluateRun(t3RootOnly, spy)
    assert.equal(rRootOnly.verdict, 'UNKNOWN')
    assert.ok(rRootOnly.reasons.includes('contradictory-cache-evidence'))

    // Invert only T3 verify_schema span hit
    const t3VerifyOnly = structuredClone(baseRun)
    const t3Verify = t3VerifyOnly.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool')
    t3Verify.hit = !t3Verify.hit
    const rVerifyOnly = proof.evaluateRun(t3VerifyOnly, spy)
    assert.equal(rVerifyOnly.verdict, 'UNKNOWN')
    assert.ok(rVerifyOnly.reasons.includes('contradictory-cache-evidence'))

    // Delete T3 verify_schema span hit
    const t3VerifyMissing = structuredClone(baseRun)
    delete t3VerifyMissing.turns[2].spans.find(s => s.op === 'gen_ai.execute_tool').hit
    const rVerifyMissing = proof.evaluateRun(t3VerifyMissing, spy)
    assert.equal(rVerifyMissing.verdict, 'UNKNOWN')
    assert.ok(rVerifyMissing.reasons.includes('contradictory-cache-evidence'))

    assert.equal(verifierCalls, 0)
  }
})

test('conflicting v1 ledger version or body returns UNKNOWN and never attributes stale-cache-reuse to T1', () => {
  let verifierCalls = 0
  const spy = {
    verifyReceipt(a, b) {
      verifierCalls++
      return globalThis.ContractDrift.verifyReceipt(a, b)
    }
  }

  // 1. v1 ledger version set to 2026-current (conflicts with T1.version / T2.served)
  const v1WrongLedgerVer = structuredClone(v1Run)
  v1WrongLedgerVer.ledger[0].version = '2026-current'
  const rVer = proof.evaluateRun(v1WrongLedgerVer, spy)
  assert.equal(rVer.verdict, 'UNKNOWN')
  assert.equal(rVer.rootCause, 'unknown')
  assert.equal(rVer.reusedFromTurn, null)
  assert.ok(rVer.reasons.includes('source-receipt-mismatch'))

  // 2. v1 ledger body.duration_ms set to 999 (conflicts with T1.body and T2.body even though version differs)
  const v1WrongLedgerBody = structuredClone(v1Run)
  v1WrongLedgerBody.ledger[0].body.duration_ms = 999
  const rBody = proof.evaluateRun(v1WrongLedgerBody, spy)
  assert.equal(rBody.verdict, 'UNKNOWN')
  assert.equal(rBody.rootCause, 'unknown')
  assert.equal(rBody.reusedFromTurn, null)
  assert.ok(rBody.reasons.includes('source-receipt-mismatch'))

  // 3. v1 ledger body omits duration_s
  const v1TrimmedLedgerBody = structuredClone(v1Run)
  delete v1TrimmedLedgerBody.ledger[0].body.duration_s
  const rTrimmed = proof.evaluateRun(v1TrimmedLedgerBody, spy)
  assert.equal(rTrimmed.verdict, 'UNKNOWN')
  assert.equal(rTrimmed.reusedFromTurn, null)
  assert.ok(rTrimmed.reasons.includes('source-receipt-mismatch'))

  // 4. T1.version mutated to 2026-current (conflicts with ledger & requested version)
  const v1BadT1Ver = structuredClone(v1Run)
  v1BadT1Ver.turns[0].version = '2026-current'
  const rBadT1Ver = proof.evaluateRun(v1BadT1Ver, spy)
  assert.equal(rBadT1Ver.verdict, 'UNKNOWN')
  assert.equal(rBadT1Ver.reusedFromTurn, null)
  assert.ok(rBadT1Ver.reasons.includes('source-receipt-mismatch'))

  // 5. T1.body mutated while ledger & T2 stay unchanged
  const v1BadT1Body = structuredClone(v1Run)
  v1BadT1Body.turns[0].body.duration_ms = 999
  const rBadT1Body = proof.evaluateRun(v1BadT1Body, spy)
  assert.equal(rBadT1Body.verdict, 'UNKNOWN')
  assert.equal(rBadT1Body.reusedFromTurn, null)
  assert.ok(rBadT1Body.reasons.includes('source-receipt-mismatch'))

  // 6. T2.served & T3.served mutated to 2026-current while ledger & T1 are 2024-legacy
  const v1BadServed = structuredClone(v1Run)
  v1BadServed.turns[1].served = '2026-current'
  v1BadServed.turns[2].served = '2026-current'
  const rBadServed = proof.evaluateRun(v1BadServed, spy)
  assert.equal(rBadServed.verdict, 'UNKNOWN')
  assert.equal(rBadServed.reusedFromTurn, null)
  assert.ok(rBadServed.reasons.includes('source-receipt-mismatch'))

  // 7. T1 claims hit=true despite being attributed as the 3-span origin turn
  const v1BadT1Hit = structuredClone(v1Run)
  v1BadT1Hit.turns[0].hit = true
  const rBadT1Hit = proof.evaluateRun(v1BadT1Hit)
  assert.equal(rBadT1Hit.verdict, 'UNKNOWN')
  assert.ok(rBadT1Hit.reasons.includes('contradictory-cache-evidence'))

  assert.equal(verifierCalls, 0)
})

test('residual schema uniformity rejects null bodies, invalid turn fields, malformed span parents, and T3 downstream spans as UNKNOWN', () => {
  // All-null bodies across ledger/T2/T3 must never pass canonical equality
  const nullBodies = structuredClone(v2Run)
  nullBodies.turns[1].body = null
  nullBodies.turns[2].body = null
  nullBodies.ledger[1].body = null
  const rNullBodies = proof.evaluateRun(nullBodies)
  assert.equal(rNullBodies.verdict, 'UNKNOWN')
  assert.ok(rNullBodies.reasons.includes('malformed-ledger-row'))
  assert.ok(rNullBodies.reasons.includes('malformed-turn'))

  // Non-boolean or mismatched pass flag
  const badPass = structuredClone(v2Run)
  badPass.turns[2].pass = false
  const rBadPass = proof.evaluateRun(badPass)
  assert.equal(rBadPass.verdict, 'UNKNOWN')
  assert.ok(rBadPass.reasons.includes('citation-mismatch'))

  // Missing T1.version on v2
  const missingT1Ver = structuredClone(v2Run)
  missingT1Ver.turns[0].version = null
  const rMissingT1Ver = proof.evaluateRun(missingT1Ver)
  assert.equal(rMissingT1Ver.verdict, 'UNKNOWN')
  assert.ok(rMissingT1Ver.reasons.includes('malformed-turn'))

  // Empty string span parent on non-root span
  const emptyParent = structuredClone(v2Run)
  emptyParent.turns[1].spans.find(s => s.op === 'gen_ai.chat').parent = ''
  const rEmptyParent = proof.evaluateRun(emptyParent)
  assert.equal(rEmptyParent.verdict, 'UNKNOWN')
  assert.ok(rEmptyParent.reasons.includes('invalid-span-id'))

  // Unexpected downstream HTTP span in Turn 3
  const extraT3Http = structuredClone(v2Run)
  extraT3Http.turns[2].spans.push({
    trace: extraT3Http.turns[2].trace,
    id: 't3http0000000001',
    parent: extraT3Http.turns[2].spans[0].id,
    op: 'http.client',
    origin: extraT3Http.turns[2].origin
  })
  const rExtraT3Http = proof.evaluateRun(extraT3Http)
  assert.equal(rExtraT3Http.verdict, 'UNKNOWN')
  assert.ok(rExtraT3Http.reasons.includes('broken-parent-link'))
})
