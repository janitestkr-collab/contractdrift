// Reverse-trace provenance engine for #verdict. Dependency-free for file://
// pages and Node tests. Never mutates docs/traces.js; reuses ContractDrift.verifyReceipt.
globalThis.ContractDriftProof = (() => {
  'use strict'

  const DOWNSTREAM_OPS = ['http.client', 'http.server', 'serialize']

  const CACHE_FIX_DIFF = [
    '--- a/agent/audit.js',
    '+++ b/agent/audit.js',
    '@@ -22,6 +22,7 @@ export function evidenceCache() {',
    '   return async (path, version, request) => {',
    "-    const key = 'GET ' + path",
    "+    const key = JSON.stringify(['GET', path, version])",
    '     const saved = cache.get(key)',
    '-    if (saved) return {...saved, hit: true}',
    '+    if (saved?.served === version) return {...saved, hit: true}',
    '+    if (saved) cache.delete(key)',
    '     const fresh = await request(version)',
    '+    if (fresh.served !== version) throw new Error(\'evidence version mismatch\')'
  ].join('\n')

  function nonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0 && value === value.trim()
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  }

  function canonicalizeValue(value) {
    if (value === undefined) return undefined
    if (value === null || typeof value === 'boolean' || typeof value === 'string') {
      return JSON.stringify(value)
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return undefined
      return Object.is(value, -0) ? '0' : JSON.stringify(value)
    }
    if (Array.isArray(value)) {
      const items = []
      for (const item of value) {
        const encoded = canonicalizeValue(item)
        if (encoded === undefined) return undefined
        items.push(encoded)
      }
      return '[' + items.join(',') + ']'
    }
    if (isPlainObject(value)) {
      const keys = Object.keys(value).sort()
      const pairs = []
      for (const k of keys) {
        const encoded = canonicalizeValue(value[k])
        if (encoded === undefined) return undefined
        pairs.push(JSON.stringify(k) + ':' + encoded)
      }
      return '{' + pairs.join(',') + '}'
    }
    return undefined
  }

  function isValidLedgerRow(row) {
    return Boolean(
      isPlainObject(row) &&
      nonEmptyString(row.origin) &&
      nonEmptyString(row.version) &&
      nonEmptyString(row.trace) &&
      isPlainObject(row.body) &&
      canonicalizeValue(row.body) !== undefined
    )
  }

  function hasValidTurnFields(turn) {
    return Boolean(
      isPlainObject(turn) &&
      nonEmptyString(turn.trace) &&
      nonEmptyString(turn.version) &&
      nonEmptyString(turn.served) &&
      isPlainObject(turn.body) &&
      canonicalizeValue(turn.body) !== undefined &&
      typeof turn.hit === 'boolean' &&
      typeof turn.pass === 'boolean' &&
      Array.isArray(turn.spans) &&
      Array.isArray(turn.tools)
    )
  }

  function linkedTo(child, parent, trace) {
    return Boolean(
      child &&
      parent &&
      child !== parent &&
      nonEmptyString(trace) &&
      nonEmptyString(parent.id) &&
      nonEmptyString(child.id) &&
      nonEmptyString(child.parent) &&
      child.id !== child.parent &&
      child.parent === parent.id &&
      nonEmptyString(parent.trace) &&
      parent.trace === trace &&
      nonEmptyString(child.trace) &&
      child.trace === trace
    )
  }

  function linkTurnSpans(turn) {
    const spans = Array.isArray(turn?.spans) ? turn.spans : []
    const tools = Array.isArray(turn?.tools) ? turn.tools : []
    const trace = nonEmptyString(turn?.trace) ? turn.trace : null

    const spanById = new Map()
    let hasInvalidSpanIds = false
    let hasDuplicateSpanIds = false
    let hasCycle = false

    for (const s of spans) {
      if (!isPlainObject(s) || !nonEmptyString(s.id)) {
        hasInvalidSpanIds = true
        continue
      }
      if (s.parent !== undefined && s.parent !== null && !nonEmptyString(s.parent)) {
        hasInvalidSpanIds = true
      }
      if (trace && (!nonEmptyString(s.trace) || s.trace !== trace)) {
        hasInvalidSpanIds = true
      }
      if (spanById.has(s.id)) {
        hasDuplicateSpanIds = true
      } else {
        spanById.set(s.id, s)
      }
      if (s.parent != null && nonEmptyString(s.parent) && s.parent === s.id) {
        hasCycle = true
      }
    }

    if (!hasCycle) {
      for (const s of spans) {
        if (!s || !nonEmptyString(s.id)) continue
        const visiting = new Set([s.id])
        let parentId = nonEmptyString(s.parent) ? s.parent : null
        while (parentId) {
          if (visiting.has(parentId)) {
            hasCycle = true
            break
          }
          visiting.add(parentId)
          const parentSpan = spanById.get(parentId)
          parentId = parentSpan && nonEmptyString(parentSpan.parent) ? parentSpan.parent : null
        }
        if (hasCycle) break
      }
    }

    const rootMatches = spans.filter(s => s && s.op === 'gen_ai.invoke_agent')
    const ambiguousRoot = rootMatches.length > 1
    const singleRoot = rootMatches.length === 1 ? rootMatches[0] : null
    const root = (
      singleRoot &&
      singleRoot.parent == null &&
      nonEmptyString(singleRoot.id) &&
      trace &&
      nonEmptyString(singleRoot.trace) &&
      singleRoot.trace === trace
    ) ? singleRoot : null

    const toolSpans = spans.filter(s => s && s.op === 'gen_ai.execute_tool')
    const probeCount = tools.filter(t => t === 'probe_endpoint').length
    const verifyCount = tools.filter(t => t === 'verify_schema').length
    const hasInvalidToolName = tools.some(t => !nonEmptyString(t))
    const ambiguousTools = hasInvalidToolName || toolSpans.length !== tools.length || probeCount > 1 || verifyCount > 1
    const probeIndex = !ambiguousTools ? tools.indexOf('probe_endpoint') : -1
    const verifyIndex = !ambiguousTools ? tools.indexOf('verify_schema') : -1
    const probe = probeIndex >= 0 ? (toolSpans[probeIndex] || null) : null
    const verify = verifyIndex >= 0 ? (toolSpans[verifyIndex] || null) : null

    const probeLinkedToRoot = linkedTo(probe, root, trace)
    const verifyLinkedToRoot = linkedTo(verify, root, trace)

    const httpClientMatches = probe
      ? spans.filter(s => s && s.op === 'http.client' && linkedTo(s, probe, trace))
      : []
    const httpClient = httpClientMatches.length === 1 ? httpClientMatches[0] : null

    const httpServerMatches = httpClient
      ? spans.filter(s => s && s.op === 'http.server' && linkedTo(s, httpClient, trace))
      : []
    const httpServer = httpServerMatches.length === 1 ? httpServerMatches[0] : null

    const serializeMatches = httpServer
      ? spans.filter(s => s && s.op === 'serialize' && linkedTo(s, httpServer, trace))
      : []
    const serialize = serializeMatches.length === 1 ? serializeMatches[0] : null

    const ambiguousDownstream = httpClientMatches.length > 1 || httpServerMatches.length > 1 || serializeMatches.length > 1
    const ambiguousSpans = ambiguousRoot || ambiguousTools || ambiguousDownstream

    const downstream = [httpClient, httpServer, serialize].filter(Boolean)
    const rawDownstream = spans.filter(s => s && DOWNSTREAM_OPS.includes(s.op))
    const orphanDownstream = rawDownstream.filter(s => !downstream.includes(s))

    const rootConv = nonEmptyString(root?.conversation) ? root.conversation : null
    const requiredConvSpans = [probe, verify].filter(Boolean)
    const consistentConv = Boolean(rootConv) &&
      requiredConvSpans.every(s => nonEmptyString(s.conversation) && s.conversation === rootConv) &&
      downstream.every(s => !s.conversation || s.conversation === rootConv)

    const graphValid = !hasInvalidSpanIds && !hasDuplicateSpanIds && !hasCycle && !ambiguousSpans

    return {
      root,
      probe,
      verify,
      probeLinkedToRoot,
      verifyLinkedToRoot,
      downstream,
      rawDownstream,
      orphanDownstream,
      conversation: consistentConv ? rootConv : null,
      hasInvalidSpanIds,
      hasDuplicateSpanIds,
      hasCycle,
      ambiguousSpans,
      graphValid
    }
  }

  function maskRun(run, options = {}) {
    const copy = structuredClone(run)
    if (options.hideLedger) {
      copy.ledger = []
    }
    if (options.breakParentLink && Array.isArray(copy.turns)) {
      for (const turn of copy.turns) {
        if (!Array.isArray(turn.spans)) continue
        for (const span of turn.spans) {
          if (span && (span.op === 'gen_ai.execute_tool' || DOWNSTREAM_OPS.includes(span.op))) {
            delete span.parent
          }
        }
      }
    }
    if (options.dropOrigin && Array.isArray(copy.turns)) {
      if (copy.turns[1]) delete copy.turns[1].origin
      if (copy.turns[2]) delete copy.turns[2].origin
    }
    return copy
  }

  function evaluateRun(run, verifier = globalThis.ContractDrift) {
    if (!verifier || typeof verifier.verifyReceipt !== 'function') {
      throw new Error('ContractDrift.verifyReceipt is required')
    }
    const turns = isPlainObject(run) && Array.isArray(run.turns) ? run.turns : []
    const t1 = isPlainObject(turns[0]) ? turns[0] : null
    const t2 = isPlainObject(turns[1]) ? turns[1] : null
    const t3 = isPlainObject(turns[2]) ? turns[2] : null

    if (!t1 || !t2 || !t3) {
      return {
        verdict: 'UNKNOWN',
        rootCause: 'unknown',
        reason: 'missing-turns',
        reasons: ['missing-turns'],
        code: null,
        verifierResult: null
      }
    }

    const l1 = linkTurnSpans(t1)
    const l2 = linkTurnSpans(t2)
    const l3 = linkTurnSpans(t3)

    const reasons = []
    const addReason = code => { if (!reasons.includes(code)) reasons.push(code) }

    const turnLinks = [l1, l2, l3]
    if (turnLinks.some(l => l.hasDuplicateSpanIds)) addReason('duplicate-span-id')
    if (turnLinks.some(l => l.hasCycle)) addReason('span-cycle')
    if (turnLinks.some(l => l.hasInvalidSpanIds)) addReason('invalid-span-id')
    if (turnLinks.some(l => l.ambiguousSpans)) addReason('ambiguous-span-binding')

    const turnsFieldsValid = hasValidTurnFields(t1) && hasValidTurnFields(t2) && hasValidTurnFields(t3)
    if (!turnsFieldsValid) {
      addReason('malformed-turn')
    }
    const distinctTurnTraces = Boolean(
      nonEmptyString(t1.trace) &&
      nonEmptyString(t2.trace) &&
      nonEmptyString(t3.trace) &&
      t1.trace !== t2.trace &&
      t2.trace !== t3.trace &&
      t1.trace !== t3.trace
    )
    if (nonEmptyString(t1.trace) && nonEmptyString(t2.trace) && nonEmptyString(t3.trace) && !distinctTurnTraces) {
      addReason('duplicate-turn-trace')
    }

    const hasOrigin = nonEmptyString(t2.origin) && nonEmptyString(t3.origin)
    if (!hasOrigin) addReason('missing-origin')
    else if (t3.origin !== t2.origin) addReason('citation-mismatch')

    const t1BodyCanon = isPlainObject(t1.body) ? canonicalizeValue(t1.body) : undefined
    const t2BodyCanon = isPlainObject(t2.body) ? canonicalizeValue(t2.body) : undefined
    const t3BodyCanon = isPlainObject(t3.body) ? canonicalizeValue(t3.body) : undefined
    const hitIsBool = typeof t2.hit === 'boolean'
    const t3HitConsistent = hitIsBool && typeof t3.hit === 'boolean' && t3.hit === t2.hit
    const passConsistent = typeof t2.pass === 'boolean' && typeof t3.pass === 'boolean' && t3.pass === t2.pass

    const citationReceiptMatchesT2 = Boolean(
      hasOrigin &&
      t3.origin === t2.origin &&
      nonEmptyString(t2.version) &&
      nonEmptyString(t3.version) &&
      t3.version === t2.version &&
      nonEmptyString(t2.served) &&
      nonEmptyString(t3.served) &&
      t3.served === t2.served &&
      t2BodyCanon !== undefined &&
      t3BodyCanon !== undefined &&
      t3BodyCanon === t2BodyCanon &&
      t3HitConsistent &&
      passConsistent
    )

    const citationOriginValid = Boolean(
      citationReceiptMatchesT2 &&
      l3.verify &&
      nonEmptyString(l3.verify.origin) &&
      l3.verify.origin === t3.origin &&
      l3.verify.origin === t2.origin &&
      typeof l3.verify.hit === 'boolean' &&
      l3.verify.hit === t2.hit &&
      l3.root &&
      nonEmptyString(l3.root.origin) &&
      l3.root.origin === t3.origin &&
      typeof l3.root.hit === 'boolean' &&
      l3.root.hit === t2.hit &&
      l2.root &&
      nonEmptyString(l2.root.origin) &&
      l2.root.origin === t2.origin &&
      l2.probe &&
      nonEmptyString(l2.probe.origin) &&
      l2.probe.origin === t2.origin &&
      l2.verify &&
      nonEmptyString(l2.verify.origin) &&
      l2.verify.origin === t2.origin &&
      l2.downstream.every(s => nonEmptyString(s.origin) && s.origin === t2.origin)
    )
    if (hasOrigin && t3.origin === t2.origin && !citationOriginValid) {
      addReason('citation-mismatch')
    }

    const conversationValid = Boolean(
      l3.verify &&
      nonEmptyString(l3.verify.conversation) &&
      l1.conversation &&
      l2.conversation &&
      l3.conversation &&
      l3.verify.conversation === l3.conversation &&
      l3.conversation === l2.conversation &&
      l1.conversation === l2.conversation
    )
    if (!conversationValid) {
      addReason('broken-conversation-link')
    }

    if (
      !l3.verifyLinkedToRoot ||
      l3.rawDownstream.length > 0 ||
      !l2.probeLinkedToRoot ||
      !l2.verifyLinkedToRoot ||
      l2.orphanDownstream.length > 0
    ) {
      addReason('broken-parent-link')
    }

    const ledger = Array.isArray(run.ledger) ? run.ledger : []
    const hasMalformedLedger = !Array.isArray(run.ledger) || ledger.some(row => !isValidLedgerRow(row))
    if (hasMalformedLedger) {
      addReason('malformed-ledger-row')
    }
    const matchingRows = hasOrigin
      ? ledger.filter(row => isPlainObject(row) && nonEmptyString(row.origin) && row.origin === t2.origin)
      : []
    let serverRow = null
    if (matchingRows.length === 0) {
      addReason('missing-ledger')
    } else if (matchingRows.length > 1) {
      addReason('duplicate-ledger-origin')
    } else {
      serverRow = matchingRows[0]
    }
    const serverRowValid = Boolean(serverRow && isValidLedgerRow(serverRow))
    const serverRowBodyCanon = serverRowValid ? canonicalizeValue(serverRow.body) : undefined

    let originTurnIndex = -1
    if (serverRow && nonEmptyString(serverRow.trace)) {
      const traceMatches = []
      turns.forEach((t, i) => {
        if (isPlainObject(t) && nonEmptyString(t.trace) && t.trace === serverRow.trace) {
          traceMatches.push(i)
        }
      })
      if (traceMatches.length === 1 && traceMatches[0] <= 1) {
        originTurnIndex = traceMatches[0]
      }
    }

    const originTurn = originTurnIndex >= 0 ? turns[originTurnIndex] : null
    const originLink = originTurnIndex === 0 ? l1 : originTurnIndex === 1 ? l2 : null

    if (!nonEmptyString(t1.origin) && originTurnIndex !== 0) {
      addReason('malformed-turn')
    }

    const originTurnOriginValid = Boolean(
      serverRow &&
      hasOrigin &&
      originTurn &&
      originLink &&
      nonEmptyString(originTurn.origin) &&
      originTurn.origin === serverRow.origin &&
      originTurn.origin === t2.origin &&
      [originLink.root, originLink.probe, originLink.verify, ...originLink.downstream].every(
        s => s && nonEmptyString(s.origin) && s.origin === originTurn.origin
      )
    )

    if (serverRow) {
      if (!originTurn || !originLink || !originTurnOriginValid) {
        addReason('untraced-origin')
      } else {
        if (!originLink.conversation || originLink.conversation !== l2.conversation) {
          addReason('broken-conversation-link')
        }
        if (
          !originLink.probeLinkedToRoot ||
          !originLink.verifyLinkedToRoot ||
          originLink.orphanDownstream.length > 0 ||
          originLink.downstream.length !== 3
        ) {
          addReason('broken-parent-link')
        }
      }
    }

    const sourceReceiptConsistent = Boolean(
      serverRowValid &&
      originTurnIndex === 0 &&
      nonEmptyString(t1.version) &&
      nonEmptyString(t1.served) &&
      nonEmptyString(t2.served) &&
      serverRow.version === t1.version &&
      serverRow.version === t1.served &&
      serverRow.version === t2.served &&
      serverRowBodyCanon !== undefined &&
      t1BodyCanon !== undefined &&
      t2BodyCanon !== undefined &&
      serverRowBodyCanon === t1BodyCanon &&
      serverRowBodyCanon === t2BodyCanon
    )
    if (serverRowValid && originTurnIndex === 0 && !sourceReceiptConsistent) {
      addReason('source-receipt-mismatch')
    }

    const t1Spans = Array.isArray(t1.spans) ? t1.spans : []
    const t2Spans = Array.isArray(t2.spans) ? t2.spans : []
    const t3Spans = Array.isArray(t3.spans) ? t3.spans : []
    const spanHitConsistent = t3HitConsistent &&
      [l2.root, l2.probe, l2.verify, l3.root, l3.verify].every(
        s => s && typeof s.hit === 'boolean' && s.hit === t2.hit
      ) &&
      t2Spans.every(s => !s || s.hit === undefined || s.hit === t2.hit) &&
      t3Spans.every(s => !s || s.hit === undefined || s.hit === t2.hit)
    const originTurnHitConsistent = originTurnIndex !== 0 || (
      typeof t1.hit === 'boolean' &&
      t1.hit === false &&
      [l1.root, l1.probe, l1.verify].every(s => s && typeof s.hit === 'boolean' && s.hit === false) &&
      t1Spans.every(s => !s || s.hit === undefined || s.hit === false) &&
      l1.rawDownstream.length === 3
    )
    const cacheSpanConsistent = hitIsBool && (
      (t2.hit === true && l2.rawDownstream.length === 0) ||
      (t2.hit === false && l2.rawDownstream.length === 3)
    )
    const cacheOriginConsistent = !serverRow || originTurnIndex < 0 || (
      t2.hit === true ? originTurnIndex === 0 : originTurnIndex === 1
    )
    if (
      !hitIsBool ||
      !t3HitConsistent ||
      !spanHitConsistent ||
      !originTurnHitConsistent ||
      !cacheSpanConsistent ||
      !cacheOriginConsistent
    ) {
      addReason('contradictory-cache-evidence')
    }

    let verifierResult = null
    const allGraphsValid = turnLinks.every(l => l.graphValid)
    if (
      serverRowValid &&
      !hasMalformedLedger &&
      hasOrigin &&
      turnsFieldsValid &&
      distinctTurnTraces &&
      citationOriginValid &&
      conversationValid &&
      allGraphsValid &&
      spanHitConsistent &&
      (originTurnIndex !== 0 || sourceReceiptConsistent)
    ) {
      const ledgerJSON = JSON.stringify({
        origin: serverRow.origin,
        version: serverRow.version,
        body: serverRow.body
      })
      const receiptJSON = JSON.stringify({
        origin: t2.origin,
        requested: t2.version,
        served: t2.served,
        body: t2.body
      })
      verifierResult = verifier.verifyReceipt(ledgerJSON, receiptJSON)
      if (!verifierResult.ok && verifierResult.code === 'invalid-origin') addReason('missing-origin')
      if (!verifierResult.ok && verifierResult.code === 'unknown-origin') addReason('missing-ledger')
    }

    const isSubstantiveRejection = Boolean(
      verifierResult &&
      !verifierResult.ok &&
      (verifierResult.code === 'version-drift' || verifierResult.code === 'body-drift')
    )
    if (verifierResult && !verifierResult.ok && !isSubstantiveRejection) {
      addReason(verifierResult.code || 'malformed-evidence')
    }

    let verdict = 'UNKNOWN'
    let rootCause = 'unknown'
    let code = verifierResult ? (verifierResult.ok ? 'ok' : verifierResult.code) : null

    const originAttributed = originTurnOriginValid && (originTurnIndex !== 0 || sourceReceiptConsistent)
    const reusedFromTurn = (originAttributed && originTurnIndex === 0) ? 1 : null

    if (reasons.length === 0 && verifierResult) {
      if (verifierResult.ok) {
        if (originTurnIndex === 1 && t2.hit === false && l2.downstream.length === 3) {
          verdict = 'SUPPORTED'
          rootCause = 'fresh-request-verified'
        } else if (originTurnIndex === 0 && t2.hit === true && l2.downstream.length === 0 && sourceReceiptConsistent) {
          verdict = 'SUPPORTED'
          rootCause = 'valid-same-version-cache-hit'
        } else {
          addReason('contradictory-cache-evidence')
        }
      } else if (
        verifierResult.code === 'version-drift' &&
        originTurnIndex === 0 &&
        t2.hit === true &&
        l2.downstream.length === 0 &&
        t1.version !== t2.version &&
        sourceReceiptConsistent
      ) {
        verdict = 'REJECTED'
        rootCause = 'stale-cache-reuse'
      } else if (
        isSubstantiveRejection &&
        originTurnIndex === 1 &&
        t2.hit === false &&
        l2.downstream.length === 3
      ) {
        verdict = 'REJECTED'
        rootCause = verifierResult.code === 'version-drift' ? 'server-version-mismatch' : 'body-drift'
      } else {
        addReason('contradictory-cache-evidence')
      }
    }

    return {
      verdict,
      rootCause,
      reason: reasons[0] || null,
      reasons,
      code,
      verifierResult,
      trace: nonEmptyString(t2.trace) ? t2.trace : null,
      conversation: l2.conversation,
      origin: nonEmptyString(t2.origin) ? t2.origin : null,
      requested: nonEmptyString(t2.version) ? t2.version : null,
      served: nonEmptyString(t2.served) ? t2.served : null,
      serverVersion: serverRowValid ? serverRow.version : null,
      hit: hitIsBool ? t2.hit : null,
      pass: typeof t2.pass === 'boolean' ? t2.pass : null,
      durationMs: isPlainObject(t2.body) && typeof t2.body.duration_ms === 'number' ? t2.body.duration_ms : null,
      linkedDownstreamCount: l2.downstream.length,
      rawDownstreamCount: l2.rawDownstream.length,
      originTurn: originAttributed ? originTurnIndex + 1 : null,
      originTrace: originAttributed ? originTurn.trace : null,
      originLinkedDownstreamCount: originLink ? originLink.downstream.length : 0,
      reusedFromTurn,
      chain: {
        t3Trace: nonEmptyString(t3.trace) ? t3.trace : null,
        t2Trace: nonEmptyString(t2.trace) ? t2.trace : null,
        originTrace: originAttributed ? originTurn.trace : null,
        downstreamOps: l2.downstream.map(s => s.op),
        originDownstreamOps: originLink ? originLink.downstream.map(s => s.op) : []
      },
      links: { t1: l1, t2: l2, t3: l3 },
      serverRow: serverRowValid ? structuredClone(serverRow) : null
    }
  }

  function evaluatePair(runs, options = {}, verifier = globalThis.ContractDrift) {
    const labels = ['A', 'B']
    const slots = runs.map((run, index) => {
      const maskedRun = maskRun(run, options)
      const proof = evaluateRun(maskedRun, verifier)
      return { label: labels[index] || String(index + 1), proof, maskedRun }
    })
    const supportedSlots = slots.filter(s => s.proof.verdict === 'SUPPORTED')
    const rejectedSlots = slots.filter(s => s.proof.verdict === 'REJECTED')
    return {
      slots,
      supportedSlot: supportedSlots.length === 1 ? supportedSlots[0].label : null,
      rejectedSlot: rejectedSlots.length === 1 ? rejectedSlots[0].label : null,
      supportedCount: supportedSlots.length,
      rejectedCount: rejectedSlots.length,
      unknownCount: slots.filter(s => s.proof.verdict === 'UNKNOWN').length
    }
  }

  return Object.freeze({
    CACHE_FIX_DIFF,
    linkTurnSpans,
    maskRun,
    evaluateRun,
    evaluatePair
  })
})()
