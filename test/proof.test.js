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
