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

  function linkedTo(child, parent, trace) {
    return Boolean(
      child &&
      parent &&
      nonEmptyString(trace) &&
      nonEmptyString(parent.id) &&
      nonEmptyString(child.id) &&
      nonEmptyString(child.parent) &&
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

    const root = spans.find(s =>
      s &&
      s.op === 'gen_ai.invoke_agent' &&
      s.parent == null &&
      nonEmptyString(s.id) &&
      trace &&
      nonEmptyString(s.trace) &&
      s.trace === trace
    ) || null

    const toolSpans = spans.filter(s => s && s.op === 'gen_ai.execute_tool')
    const probeIndex = tools.indexOf('probe_endpoint')
    const verifyIndex = tools.indexOf('verify_schema')
    const probe = probeIndex >= 0 ? (toolSpans[probeIndex] || null) : null
    const verify = verifyIndex >= 0 ? (toolSpans[verifyIndex] || null) : null

    const probeLinkedToRoot = linkedTo(probe, root, trace)
    const verifyLinkedToRoot = linkedTo(verify, root, trace)

    const httpClient = probe
      ? spans.find(s => s && s.op === 'http.client' && linkedTo(s, probe, trace)) || null
      : null
    const httpServer = httpClient
      ? spans.find(s => s && s.op === 'http.server' && linkedTo(s, httpClient, trace)) || null
      : null
    const serialize = httpServer
      ? spans.find(s => s && s.op === 'serialize' && linkedTo(s, httpServer, trace)) || null
      : null

    const downstream = [httpClient, httpServer, serialize].filter(Boolean)
    const rawDownstream = spans.filter(s => s && DOWNSTREAM_OPS.includes(s.op))
    const orphanDownstream = rawDownstream.filter(s => !downstream.includes(s))

    const rootConv = nonEmptyString(root?.conversation) ? root.conversation : null
    const requiredConvSpans = [probe, verify].filter(Boolean)
    const consistentConv = Boolean(rootConv) &&
      requiredConvSpans.every(s => nonEmptyString(s.conversation) && s.conversation === rootConv) &&
      downstream.every(s => !s.conversation || s.conversation === rootConv)

    return {
      root,
      probe,
      verify,
      probeLinkedToRoot,
      verifyLinkedToRoot,
      downstream,
      rawDownstream,
      orphanDownstream,
      conversation: consistentConv ? rootConv : null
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
    const turns = Array.isArray(run?.turns) ? run.turns : []
    const t1 = turns[0] || null
    const t2 = turns[1] || null
    const t3 = turns[2] || null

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

    const hasOrigin = nonEmptyString(t2.origin) && nonEmptyString(t3.origin)
    if (!hasOrigin) addReason('missing-origin')
    else if (t3.origin !== t2.origin) addReason('citation-mismatch')

    const citationOriginValid = Boolean(
      hasOrigin &&
      t3.origin === t2.origin &&
      l3.verify &&
      nonEmptyString(l3.verify.origin) &&
      l3.verify.origin === t3.origin &&
      l3.verify.origin === t2.origin &&
      l3.root &&
      nonEmptyString(l3.root.origin) &&
      l3.root.origin === t3.origin &&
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
      l3.conversation &&
      l2.conversation &&
      l3.verify.conversation === l3.conversation &&
      l3.conversation === l2.conversation
    )
    if (!conversationValid) {
      addReason('broken-conversation-link')
    }

    if (!l3.verifyLinkedToRoot || !l2.probeLinkedToRoot || !l2.verifyLinkedToRoot || l2.orphanDownstream.length > 0) {
      addReason('broken-parent-link')
    }

    const ledger = Array.isArray(run.ledger) ? run.ledger : []
    const matchingRows = hasOrigin
      ? ledger.filter(row => row && nonEmptyString(row.origin) && row.origin === t2.origin)
      : []
    let serverRow = null
    if (matchingRows.length === 0) {
      addReason('missing-ledger')
    } else if (matchingRows.length > 1) {
      addReason('duplicate-ledger-origin')
    } else {
      serverRow = matchingRows[0]
    }

    let verifierResult = null
    if (serverRow && hasOrigin && citationOriginValid && conversationValid) {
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

    let originTurnIndex = -1
    if (serverRow && nonEmptyString(serverRow.trace)) {
      const traceMatches = []
      turns.forEach((t, i) => {
        if (t && nonEmptyString(t.trace) && t.trace === serverRow.trace) {
          traceMatches.push(i)
        }
      })
      if (traceMatches.length === 1 && traceMatches[0] <= 1) {
        originTurnIndex = traceMatches[0]
      }
    }

    const originTurn = originTurnIndex >= 0 ? turns[originTurnIndex] : null
    const originLink = originTurnIndex === 0 ? l1 : originTurnIndex === 1 ? l2 : null

    const originTurnOriginValid = Boolean(
      serverRow &&
      hasOrigin &&
      originTurn &&
      originLink &&
      nonEmptyString(originTurn.origin) &&
      originTurn.origin === serverRow.origin &&
      originTurn.origin === t2.origin &&
      [originLink.root, originLink.probe, ...originLink.downstream].every(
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
        if (!originLink.probeLinkedToRoot || originLink.orphanDownstream.length > 0 || originLink.downstream.length !== 3) {
          addReason('broken-parent-link')
        }
      }
    }

    let verdict = 'UNKNOWN'
    let rootCause = 'unknown'
    let code = verifierResult ? (verifierResult.ok ? 'ok' : verifierResult.code) : null

    const reusedFromTurn = (originTurnOriginValid && originTurnIndex === 0) ? 1 : null

    if (reasons.length === 0 && verifierResult) {
      if (verifierResult.ok) {
        if (originTurnIndex === 1 && l2.downstream.length === 3) {
          verdict = 'SUPPORTED'
          rootCause = 'fresh-request-verified'
        } else if (originTurnIndex === 0 && t2.hit === true && l2.downstream.length === 0) {
          verdict = 'SUPPORTED'
          rootCause = 'valid-same-version-cache-hit'
        } else {
          addReason('ambiguous-span-state')
        }
      } else if (verifierResult.code === 'version-drift' && originTurnIndex === 0 && t2.hit === true && l2.downstream.length === 0) {
        verdict = 'REJECTED'
        rootCause = 'stale-cache-reuse'
      } else if (originTurnIndex === 1 && l2.downstream.length === 3) {
        verdict = 'REJECTED'
        rootCause = verifierResult.code === 'version-drift' ? 'server-version-mismatch' : verifierResult.code
      } else {
        addReason('ambiguous-span-state')
      }
    }

    return {
      verdict,
      rootCause,
      reason: reasons[0] || null,
      reasons,
      code,
      verifierResult,
      trace: t2.trace,
      conversation: l2.conversation,
      origin: nonEmptyString(t2.origin) ? t2.origin : null,
      requested: t2.version,
      served: t2.served,
      serverVersion: serverRow ? serverRow.version : null,
      hit: Boolean(t2.hit),
      pass: Boolean(t2.pass),
      durationMs: t2.body && typeof t2.body.duration_ms === 'number' ? t2.body.duration_ms : null,
      linkedDownstreamCount: l2.downstream.length,
      rawDownstreamCount: l2.rawDownstream.length,
      originTurn: originTurnOriginValid ? originTurnIndex + 1 : null,
      originTrace: originTurnOriginValid ? originTurn.trace : null,
      originLinkedDownstreamCount: originLink ? originLink.downstream.length : 0,
      reusedFromTurn,
      chain: {
        t3Trace: t3.trace,
        t2Trace: t2.trace,
        originTrace: originTurnOriginValid ? originTurn.trace : null,
        downstreamOps: l2.downstream.map(s => s.op),
        originDownstreamOps: originLink ? originLink.downstream.map(s => s.op) : []
      },
      links: { t1: l1, t2: l2, t3: l3 },
      serverRow: serverRow ? structuredClone(serverRow) : null
    }
  }

  function evaluatePair(runs, options = {}, verifier = globalThis.ContractDrift) {
    const labels = ['A', 'B']
    const slots = runs.map((run, index) => {
      const maskedRun = maskRun(run, options)
      const proof = evaluateRun(maskedRun, verifier)
      return { label: labels[index] || String(index + 1), proof, maskedRun }
    })
    return {
      slots,
      supportedSlot: slots.find(s => s.proof.verdict === 'SUPPORTED')?.label || null,
      rejectedSlot: slots.find(s => s.proof.verdict === 'REJECTED')?.label || null,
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
