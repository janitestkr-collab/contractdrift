'use strict'

const runs = globalThis.reverseRuns
const $ = selector => document.querySelector(selector)
const pretty = value => JSON.stringify(value, null, 2)
const short = id => (typeof id === 'string' && id.length > 0 ? id.slice(0, 8) : String(id ?? 'missing'))
const ms = s => (s.end - s.start) * 1000
const duration = s => ms(s).toFixed(3) + ' ms'
const reasons = [
  'Both audits start cold. Each server response supplies duration_s and duration_ms for the legacy client.',
  'Both said PASS. Legacy already had duration_ms, so v1 passed the field check despite a version warning. The v2 cache keys on the client contract and checks the served version, forcing a fresh GET here.',
  'Neither agent made another GET. The v1 citation repeats the legacy receipt from Turn 1. Only v2 cites a response served for the current client.'
]

const SYNTHETIC_PRESETS = [
  {
    fixture: 'Synthetic fresh receipt (captured presets unlock after reveal)',
    expected: { origin: 'sample-fresh-42', version: '2026-current', body: { duration_ms: 12500 } },
    client: { origin: 'sample-fresh-42', requested: '2026-current', served: '2026-current', body: { duration_ms: 12500 } }
  },
  {
    fixture: 'Synthetic stale version receipt (captured presets unlock after reveal)',
    expected: { origin: 'sample-stale-42', version: '2024-legacy', body: { duration_ms: 12500, duration_s: 12.5 } },
    client: { origin: 'sample-stale-42', requested: '2026-current', served: '2024-legacy', body: { duration_ms: 12500, duration_s: 12.5 } }
  },
  {
    fixture: 'Synthetic nested build',
    expected: { origin: 'sample-42', version: '2026-current', body: { builds: [{ metrics: { duration_ms: 12500 } }] } },
    client: { origin: 'sample-42', requested: '2026-current', served: '2026-current', body: { builds: [{ metrics: { duration_ms: 12501 } }] } }
  },
  {
    fixture: 'Synthetic receipt without its origin',
    expected: { origin: 'sample-missing-42', version: '2026-current', body: { duration_ms: 12500 } },
    client: { requested: '2026-current', served: '2026-current', body: { duration_ms: 12500 } }
  }
]

// Blind A/B #verdict challenge state (in-memory only, zero storage).
const proofApi = globalThis.ContractDriftProof
const abState = {
  order: Math.random() < 0.5 ? [0, 1] : [1, 0],
  revealed: false,
  pickedRunIndex: null,
  hideLedger: false,
  breakParentLink: false
}
let currentTurnIndex = 1
let currentPresetIndex = 0
let walkthroughRendered = false
let presetBlindMode = null

function isBlindLocked() {
  return location.hash === '#verdict' && !abState.revealed
}

function element(tag, text, className) {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (className) el.className = className
  return el
}

function select(group, index) {
  Array.from($(group).children).forEach((button, i) => {
    button.setAttribute('aria-pressed', i === index)
  })
}

function bind(group, action) {
  Array.from($(group).children).forEach((button, i) => {
    button.addEventListener('click', () => action(i))
  })
}

function label(turn, span) {
  if (span.op !== 'gen_ai.execute_tool') return span.op
  return turn.tools[turn.spans.filter(s => s.op === span.op).findIndex(s => s.id === span.id)]
}

function clearDialog() {
  const dlg = $('dialog')
  if (dlg) {
    if (dlg.open && typeof dlg.close === 'function') dlg.close()
    else dlg.open = false
    dlg.scrollTop = 0
  }
  $('#span-title').textContent = ''
  $('#timing').textContent = ''
  $('#context').textContent = ''
  $('#attributes').textContent = ''
  $('#evidence').textContent = ''
}

function inspect(version, index, span, blind) {
  const turn = runs[version].turns[index]
  if (blind) {
    $('#span-title').textContent = 'Candidate ' + blind.label + ' / ' + label(turn, span)
    $('#timing').textContent = 'Turn ' + (index + 1) + '  /  ' + duration(span) + '  /  starts +' +
      ((span.start - turn.spans[0].start) * 1000).toFixed(3) + ' ms'
    $('#context').textContent = 'Blind A/B inspection. Revision labels and real IDs stay hidden until you choose or reveal.'
    $('#attributes').textContent = pretty(blind.aliases.span(span))
    const evidence = {
      question: turn.question,
      requested: turn.version,
      origin: turn.origin ? blind.aliases.origin(turn.origin) : turn.origin,
      hit: turn.hit,
      pass: turn.pass,
      body: turn.body
    }
    if (!blind.hideLedger) evidence.served = turn.served
    $('#evidence').textContent = pretty(evidence)
  } else {
    $('#span-title').textContent = 'v' + (version + 1) + ' / ' + label(turn, span)
    $('#timing').textContent = 'Turn ' + (index + 1) + '  /  ' + duration(span) + '  /  starts +' +
      ((span.start - turn.spans[0].start) * 1000).toFixed(3) + ' ms'
    $('#context').textContent = index === 1 ? reasons[1] : reasons[index] + ' ' + reasons[1]
    $('#attributes').textContent = pretty(span)
    const { question, answer, version: requested, served, origin, hit, mismatch, body } = turn
    $('#evidence').textContent = pretty({ question, answer, requested, served, origin, hit, mismatch, body })
  }
  $('dialog').showModal()
  $('dialog').scrollTop = 0
}

// Both probes start at x = 0. Labels carry the measured duration, so
// sub-millisecond spans need no artificial minimum bar.
function spanButton(version, index, span, scale, blind) {
  const turn = runs[version].turns[index]
  const name = label(turn, span)
  const button = element('button', undefined, 'span')
  button.type = 'button'
  const prefix = blind ? 'Candidate ' + blind.label : 'v' + (version + 1)
  button.setAttribute('aria-label', 'Inspect ' + prefix + ' ' + name + ', ' + duration(span))
  button.append(element('span', name), element('span', duration(span)))
  if (scale) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    const bar = document.createElementNS(svg.namespaceURI, 'rect')
    svg.setAttribute('viewBox', '0 0 1000 8')
    svg.setAttribute('preserveAspectRatio', 'none')
    svg.setAttribute('aria-hidden', 'true')
    bar.setAttribute('x', (span.start - scale.start) * 1000000 / scale.duration)
    bar.setAttribute('width', ms(span) * 1000 / scale.duration)
    bar.setAttribute('height', 8)
    svg.append(bar)
    button.append(svg)
  }
  button.addEventListener('click', () => inspect(version, index, span, blind))
  return button
}

function clearWalkthrough() {
  $('#comparison').replaceChildren()
  $('#spans').replaceChildren()
  $('#bookends').replaceChildren()
  $('#reason').textContent = ''
  $('#all summary').textContent = 'Inspect every span'
  walkthroughRendered = false
}

function renderBookends() {
  const bookends = $('#bookends')
  bookends.replaceChildren()
  for (const index of [0, 2]) {
    const block = element('div', undefined, 'conversation')
    block.append(element('h3', 'Turn ' + (index + 1)), element('blockquote', runs[0].turns[index].question))
    const answers = element('div', undefined, 'pair')
    runs.forEach((run, v) => {
      const turn = run.turns[index]
      const col = element('div')
      col.append(element('h4', 'v' + (v + 1) + ' / ' + short(turn.origin)), element('p', turn.answer))
      answers.append(col)
    })
    block.append(answers)
    bookends.append(block)
  }
}

function renderTurn(index) {
  currentTurnIndex = index
  select('#turns', index)
  if (isBlindLocked()) {
    clearWalkthrough()
    return
  }
  const overview = $('#comparison')
  const all = $('#spans')
  overview.replaceChildren()
  all.replaceChildren()
  let count = 0
  const op = index === 2 ? 'verify_schema' : 'probe_endpoint'
  const targets = runs.map(({ turns }) => turns[index].spans.find(s => label(turns[index], s) === op))
  const maxDuration = Math.max(...targets.map(ms))
  runs.forEach(({ turns }, version) => {
    const turn = turns[index]
    const tag = 'v' + (version + 1)
    const focus = targets[version]
    const scale = { start: focus.start, duration: maxDuration }
    const downstream = turn.spans.filter(s => ['http.client', 'http.server', 'serialize'].includes(s.op))
    const title = index === 2 ? (turn.mismatch ? 'Stale citation' : 'Current citation')
      : turn.hit ? 'Stale hit' : 'Fresh GET'
    const panel = element('div', undefined, 'run')
    const heading = element('h2', title)
    heading.prepend(element('span', tag), ' ')
    panel.append(heading, element('p', 'Origin ' + short(turn.origin) + ' / ' + turn.served, 'meta'))
    panel.append(spanButton(version, index, focus, scale))
    if (downstream.length) {
      downstream.forEach(s => panel.append(spanButton(version, index, s, scale)))
    } else {
      panel.append(element('p', index === 2 ? 'Cites Turn 2 without a new request.' : '0 downstream spans', 'absence'))
    }
    overview.append(panel)
    const list = element('div')
    list.append(element('h3', tag + ' / Trace ' + short(turn.trace) + ' / ' + turn.spans.length + ' spans'))
    for (const span of turn.spans) list.append(spanButton(version, index, span))
    all.append(list)
    count += turn.spans.length
  })
  $('#reason').textContent = reasons[index]
  $('#all summary').textContent = 'Inspect all ' + count + ' spans from Turn ' + (index + 1)
}

function renderWalkthrough() {
  if (isBlindLocked()) {
    clearWalkthrough()
    return
  }
  if (!walkthroughRendered) {
    renderBookends()
    walkthroughRendered = true
  }
  renderTurn(currentTurnIndex)
}

for (const run of runs) {
  $('#sources').append(element('pre', run.file + '\nRevision ' + run.revision + '\nSHA-256 ' + run.sha256))
}
bind('#turns', renderTurn)

const input = $('#receipt')
let expected
const messages = {
  'invalid-json': 'Finish the JSON or restore a matching receipt.',
  'duplicate-key': 'A field appears twice, including after escape decoding.',
  'invalid-origin': 'A nonempty origin ID is required.',
  'unknown-origin': 'The server has no matching origin for this receipt.',
  'invalid-row': 'Enter a receipt object.',
  'missing-body': 'The body is required.',
  'depth-limit': 'The nesting limit is 256.',
  'exponent-limit': 'The exponent exceeds 128 characters.'
}

function check() {
  const result = globalThis.ContractDrift.verifyReceipt(pretty(expected), input.value)
  $('#lab-verdict').textContent = result.ok ? 'Pass' : 'Rejected'
  let explanation = 'Origin, both contract versions and the full body match.'
  if (!result.ok) {
    const reason = result.code === 'version-drift' ? 'Server record requires ' + result.detail + '.'
      : result.code === 'body-drift' ? 'Field ' + result.detail + ' in the client receipt.'
      : messages[result.code] || 'Check the field type and value.'
    explanation = (result.path ? result.path + '  /  ' : '') + reason
  }
  $('#explanation').textContent = explanation
}

function matching() {
  const { origin, version, body } = expected
  return { origin, requested: version, served: version, body: structuredClone(body) }
}

function loadPreset(index) {
  currentPresetIndex = index
  select('#presets', index)
  const blind = isBlindLocked()
  presetBlindMode = blind
  let client
  if (blind) {
    const preset = SYNTHETIC_PRESETS[index] || SYNTHETIC_PRESETS[0]
    expected = structuredClone(preset.expected)
    client = structuredClone(preset.client)
    $('#fixture').textContent = preset.fixture
  } else {
    const run = runs[index === 1 ? 0 : 1]
    const turn = run.turns[1]
    const { origin, version, body } = run.ledger.find(r => r.origin === turn.origin)
    expected = { origin, version, body }
    if (index === 2) {
      expected = { origin: 'sample-42', version, body: { builds: [{ metrics: body }] } }
    }
    client = matching()
    if (index === 1) client.requested = turn.version
    if (index === 2) client.body.builds[0].metrics.duration_ms++
    if (index === 3) delete client.origin
    $('#fixture').textContent = [
      'Captured v2 receipt from Turn 2', 'Captured v1 reuse from Turn 2',
      'Synthetic nested build', 'Edited v2 receipt without its origin'
    ][index]
  }
  $('#expected').textContent = pretty(expected)
  input.value = pretty(client)
  check()
}

function syncBlindMode() {
  const blind = isBlindLocked()
  const spoiler = $('#trace-spoiler')
  const summary = $('#trace-spoiler-summary')
  if (blind) {
    clearWalkthrough()
    clearDialog()
    spoiler.open = false
    summary.textContent = 'Annotated walkthrough (spoilers hidden during blind verdict)'
  } else {
    renderWalkthrough()
    summary.textContent = 'Annotated v1 vs v2 walkthrough'
  }
  if (presetBlindMode !== blind) {
    loadPreset(currentPresetIndex)
  }
}

$('#trace-spoiler').addEventListener('toggle', () => {
  const spoiler = $('#trace-spoiler')
  if (spoiler.open && isBlindLocked()) {
    clearWalkthrough()
    $('#reason').textContent = 'Annotated walkthrough stays hidden during the blind verdict. Choose a candidate, reveal the verdict, or switch to Trace diff (#trace) to unlock.'
  }
})

input.addEventListener('input', () => {
  select('#presets', -1)
  $('#fixture').textContent = 'Edited receipt against ' + short(expected.origin)
  check()
})
$('#restore').addEventListener('click', () => {
  select('#presets', -1)
  $('#fixture').textContent = 'Matching control for ' + short(expected.origin)
  input.value = pretty(matching())
  check()
})
bind('#presets', loadPreset)

$('#batch').addEventListener('click', async event => {
  const button = event.currentTarget
  const output = $('#batch-result')
  const counts = { flat: 0, nested: 0, controls: 0 }
  const body = version => runs[1].ledger.find(row => row.version === version).body
  let tested = 0
  button.disabled = true
  try {
    for (const sample of globalThis.mutationCases(body)) {
      if (tested % 64 === 0) {
        output.textContent = 'Checking case ' + (tested + 1) + ' of 1024…'
        await new Promise(requestAnimationFrame)
      }
      const result = globalThis.ContractDrift.verifyReceipt(sample.row, sample.text)
      const actual = result.ok ? null : result.code
      if (actual !== sample.code) {
        output.textContent = 'Unexpected result on ' + sample.shape + ' case ' + (tested + 1) + '.'
        return
      }
      counts[result.ok ? 'controls' : sample.shape]++
      tested++
    }
    output.textContent = 'Rejected ' + counts.flat + ' flat and ' + counts.nested +
      ' nested mutations. Accepted ' + counts.controls + ' controls.'
  } catch {
    output.textContent = 'Check interrupted. Reload to retry.'
  } finally {
    button.disabled = false
  }
})

function addFact(dl, key, value) {
  dl.append(element('dt', key), element('dd', value))
}

function collectUnknownReasons(evaluation) {
  const list = []
  for (const slot of evaluation.slots) {
    if (slot.proof.verdict === 'UNKNOWN') {
      for (const reason of slot.proof.reasons) {
        if (!list.includes(reason)) list.push(reason)
      }
    }
  }
  return list
}

function describeMaskBanner(evaluation) {
  const parts = []
  if (abState.hideLedger) {
    parts.push('Server ledger hidden in memory — missing spans alone never prove a cache bug because a valid same-version cache hit also has 0 downstream spans.')
  }
  if (abState.breakParentLink) {
    parts.push('Span parent links broken in memory — without strict tool -> http.client -> http.server -> serialize and invoke_agent -> tool links, root cause cannot be proven.')
  }
  if (parts.length) {
    return 'UNKNOWN — Inconclusive (restore evidence to grade). ' + parts.join(' ') + ' Click Restore to re-verify against the untouched archive.'
  }
  if (evaluation.unknownCount > 0) {
    const reasonsText = collectUnknownReasons(evaluation).join(', ') || 'evidence-failure'
    return 'UNKNOWN — Inconclusive (unmasked evidence failure: ' + reasonsText + '). Root cause cannot be proven.'
  }
  const supportedCount = evaluation.slots.filter(slot => slot.proof.verdict === 'SUPPORTED').length
  const rejectedCount = evaluation.slots.filter(slot => slot.proof.verdict === 'REJECTED').length
  if (evaluation.slots.length !== 2 || supportedCount !== 1 || rejectedCount !== 1) {
    return 'Not graded — requires one SUPPORTED and one REJECTED proof (' + supportedCount + ' SUPPORTED, ' + rejectedCount + ' REJECTED).'
  }
  return ''
}

function buildBlindAliases(evaluation) {
  const originMap = new Map()
  let nextOrigin = 1
  const aliasOrigin = value => {
    if (typeof value !== 'string' || !value.trim()) return value
    if (!originMap.has(value)) originMap.set(value, 'origin-' + nextOrigin++)
    return originMap.get(value)
  }

  return evaluation.slots.map(slot => {
    const tag = slot.label.toLowerCase()
    const run = slot.maskedRun
    const traceMap = new Map()
    const convMap = new Map()
    const spanMap = new Map()
    let extraTrace = 1
    let extraConv = 1
    let nextSpan = 1

    const registerTrace = (value, preferred) => {
      if (typeof value !== 'string' || !value.trim()) return value
      if (!traceMap.has(value)) {
        traceMap.set(value, preferred || ('trace-' + tag + '-' + extraTrace++))
      }
      return traceMap.get(value)
    }

    const aliasTrace = value => registerTrace(value)

    const aliasConv = value => {
      if (typeof value !== 'string' || !value.trim()) return value
      if (!convMap.has(value)) {
        convMap.set(value, extraConv === 1 ? 'conv-' + tag : 'conv-' + tag + '-' + extraConv)
        extraConv++
      }
      return convMap.get(value)
    }

    const aliasSpanId = value => {
      if (typeof value !== 'string' || !value.trim()) return value
      if (!spanMap.has(value)) spanMap.set(value, 'span-' + tag + '-' + nextSpan++)
      return spanMap.get(value)
    }

    const t1 = run.turns?.[0]
    const t2 = run.turns?.[1]
    const t3 = run.turns?.[2]

    if (t2?.trace) registerTrace(t2.trace, 'trace-' + tag)
    if (t1?.trace) registerTrace(t1.trace, 'trace-' + tag + '-t1')
    if (t3?.trace) registerTrace(t3.trace, 'trace-' + tag + '-t3')

    if (t1?.origin) aliasOrigin(t1.origin)
    if (t2?.origin) aliasOrigin(t2.origin)
    if (t3?.origin) aliasOrigin(t3.origin)
    for (const row of (run.ledger || [])) {
      if (row?.origin) aliasOrigin(row.origin)
      if (row?.trace) aliasTrace(row.trace)
    }
    for (const turn of (run.turns || [])) {
      for (const s of (turn?.spans || [])) {
        if (!s) continue
        if (s.trace) aliasTrace(s.trace)
        if (s.conversation) aliasConv(s.conversation)
        if (s.origin) aliasOrigin(s.origin)
        if (s.id) aliasSpanId(s.id)
      }
      for (const s of (turn?.spans || [])) {
        if (s?.parent) aliasSpanId(s.parent)
      }
    }

    const aliasSpan = span => {
      const out = structuredClone(span)
      if (out.trace !== undefined) out.trace = aliasTrace(out.trace)
      if (out.id !== undefined) out.id = aliasSpanId(out.id)
      if (out.parent !== undefined) out.parent = aliasSpanId(out.parent)
      if (out.conversation !== undefined) out.conversation = aliasConv(out.conversation)
      if (out.origin !== undefined) out.origin = aliasOrigin(out.origin)
      return out
    }

    return {
      origin: aliasOrigin,
      trace: aliasTrace,
      conv: aliasConv,
      spanId: aliasSpanId,
      span: aliasSpan
    }
  })
}

function renderVerdict() {
  const orderedRuns = abState.order.map(index => runs[index])
  const evaluation = proofApi.evaluatePair(orderedRuns, {
    hideLedger: abState.hideLedger,
    breakParentLink: abState.breakParentLink
  })
  const masked = abState.hideLedger || abState.breakParentLink
  const supportedSlots = evaluation.slots.filter(slot => slot.proof.verdict === 'SUPPORTED')
  const rejectedSlots = evaluation.slots.filter(slot => slot.proof.verdict === 'REJECTED')
  const gradablePair = evaluation.unknownCount === 0 &&
    evaluation.slots.length === 2 &&
    supportedSlots.length === 1 &&
    rejectedSlots.length === 1
  const blindAliases = abState.revealed ? null : buildBlindAliases(evaluation)

  $('#refute-ledger').setAttribute('aria-pressed', abState.hideLedger)
  $('#refute-parent').setAttribute('aria-pressed', abState.breakParentLink)
  $('#refute-restore').disabled = !masked

  const banner = $('#refute-banner')
  const bannerText = describeMaskBanner(evaluation)
  banner.textContent = bannerText
  banner.hidden = !bannerText

  const pairEl = $('#ab-pair')
  pairEl.replaceChildren()
  const probes = evaluation.slots.map(slot => slot.proof.links.t2.probe).filter(Boolean)
  const maxDuration = probes.length ? Math.max(...probes.map(ms)) : 1

  evaluation.slots.forEach((slot, pos) => {
    const runIndex = abState.order[pos]
    const run = slot.maskedRun
    const t1 = run.turns[0]
    const t2 = run.turns[1]
    const t3 = run.turns[2]
    const proof = slot.proof
    const isUnknown = proof.verdict === 'UNKNOWN'
    const aliases = blindAliases ? blindAliases[pos] : null
    const blind = aliases ? { label: slot.label, hideLedger: abState.hideLedger, aliases } : null

    const card = element('article', undefined, 'candidate' + (masked || isUnknown ? ' is-masked' : ''))
    const head = element('div', undefined, 'candidate-head')
    const titleText = abState.revealed
      ? 'Candidate ' + slot.label + ' · v' + (runIndex + 1) + ' (' + short(t2.trace) + ')'
      : 'Candidate ' + slot.label
    head.append(element('h3', titleText))

    const pill = element('span', undefined, 'status-pill')
    if (isUnknown) {
      const tag = masked ? 'masked' : (proof.reason || 'evidence-failure')
      pill.textContent = abState.revealed ? 'UNKNOWN · ' + tag : 'PASS · verdict UNKNOWN'
      pill.classList.add('is-unknown')
    } else if (abState.revealed) {
      pill.textContent = proof.verdict === 'SUPPORTED' ? 'SUPPORTED · ok' : 'REJECTED · ' + proof.code
      pill.classList.add(proof.verdict === 'SUPPORTED' ? 'is-supported' : 'is-rejected')
    } else {
      pill.textContent = 'PASS · 0 errors'
    }
    head.append(pill)
    card.append(head)

    const focus = proof.links.t2.probe
    const convSource = proof.conversation || t3.spans?.[0]?.conversation || ''
    const displayTrace = id => (aliases ? aliases.trace(id) : short(id))
    const displayShortOrigin = id => (aliases ? aliases.origin(id) : short(id))
    const displayFullOrigin = id => (aliases ? aliases.origin(id) : id)
    const displayConv = id => (aliases ? aliases.conv(id) : short(id))

    const facts = element('dl', undefined, 'facts')
    addFact(facts, 'Requested', String(t2?.version ?? 'missing'))
    addFact(facts, 'duration_ms', t2?.body && typeof t2.body === 'object' && 'duration_ms' in t2.body ? String(t2.body.duration_ms) : 'missing')
    addFact(facts, 'Turn 2 trace', (t2?.trace ? displayTrace(t2.trace) : 'missing') + ' (' + (Array.isArray(t2?.spans) ? t2.spans.length : 0) + ' spans)')
    addFact(facts, 'Turn 2 probe', (focus ? duration(focus) : 'missing span') + ' · cache.hit: ' + String(t2?.hit))
    addFact(facts, 'Turn 3 cites', 'origin ' + (t3?.origin ? displayShortOrigin(t3.origin) : 'missing') + ' (conv ' + (convSource ? displayConv(convSource) : 'missing') + ')')
    addFact(facts, 'Turn 1 receipt', (t1?.origin ? displayShortOrigin(t1.origin) : 'missing') + ' (' + String(t1?.version ?? 'missing') + ')')
    card.append(facts)

    const traceBox = element('div', undefined, 'candidate-trace')
    traceBox.append(element('p', 'Turn 2 parent-linked spans', 'candidate-subhead'))
    if (focus) {
      const scale = { start: focus.start, duration: maxDuration }
      traceBox.append(spanButton(runIndex, 1, focus, scale, blind))
      if (abState.breakParentLink) {
        traceBox.append(element('p', 'Parent links masked — 0 verified parent/id links (root cause: UNKNOWN).', 'masked-note'))
      } else if (!proof.links.t2.probeLinkedToRoot || proof.links.t2.orphanDownstream.length > 0) {
        traceBox.append(element('p', 'Unmasked span link failure — cannot verify parent/id chain (root cause: UNKNOWN).', 'masked-note'))
      } else if (proof.links.t2.downstream.length) {
        for (const s of proof.links.t2.downstream) {
          traceBox.append(spanButton(runIndex, 1, s, scale, blind))
        }
      } else {
        traceBox.append(element('p', '0 linked downstream spans', 'absence'))
      }
    } else {
      traceBox.append(element('p', 'Probe span missing (root cause: UNKNOWN).', 'masked-note'))
    }
    card.append(traceBox)

    const ledgerBox = element('div', undefined, 'candidate-ledger')
    ledgerBox.append(element('p', 'Server ledger join (full origin)', 'candidate-subhead'))
    if (abState.hideLedger) {
      ledgerBox.append(element('p', 'Ledger hidden in memory — cannot verify origin against server record (root cause: UNKNOWN).', 'masked-note'))
    } else if (!proof.serverRow) {
      ledgerBox.append(element('p', 'Unmasked evidence failure (' + (proof.reasons.join(', ') || 'missing-ledger') + ') — cannot verify origin against server record (root cause: UNKNOWN).', 'masked-note'))
    } else {
      const originLabel = abState.breakParentLink
        ? 'parent links masked (root cause: UNKNOWN)'
        : proof.originTurn ? 'Turn ' + proof.originTurn + ' trace ' + displayTrace(proof.originTrace) : 'untraced (root cause: UNKNOWN)'
      ledgerBox.append(
        element('p', 'Origin: ' + displayFullOrigin(proof.serverRow.origin)),
        element('p', 'Server version: ' + proof.serverRow.version + ' · ' + originLabel),
        element('p', 'Server body: ' + JSON.stringify(proof.serverRow.body))
      )
    }
    card.append(ledgerBox)

    pairEl.append(card)
  })

  const revealEl = $('#ab-reveal')
  if (!abState.revealed) {
    revealEl.hidden = true
    revealEl.classList.remove('is-inconclusive')
    revealEl.replaceChildren()
    syncBlindMode()
    return
  }

  revealEl.hidden = false
  revealEl.classList.toggle('is-inconclusive', !gradablePair)
  revealEl.replaceChildren()

  const slotDescriptor = pos => {
    const runIdx = abState.order[pos]
    const slot = evaluation.slots[pos]
    const traceId = slot?.proof?.trace || slot?.maskedRun?.turns?.[1]?.trace
    return 'v' + (runIdx + 1) + ' (Trace ' + short(traceId) + ')'
  }
  const pickedPos = abState.pickedRunIndex !== null
    ? abState.order.indexOf(abState.pickedRunIndex)
    : -1
  const pickedSlot = pickedPos >= 0 ? evaluation.slots[pickedPos] : null
  const otherPos = pickedPos === 0 ? 1 : pickedPos === 1 ? 0 : -1

  let headlineText
  let summaryNote
  if (evaluation.unknownCount > 0) {
    const allReasons = collectUnknownReasons(evaluation)
    headlineText = 'UNKNOWN — Inconclusive (restore evidence or check unmasked failure)'
    summaryNote = masked
      ? 'Live verifier status is UNKNOWN because an in-memory refute mask is active. Click Restore above to re-run verifyReceipt on the intact ledger and parent links before grading.'
      : 'Live verifier status is UNKNOWN due to an unmasked evidence failure (' + (allReasons.join(', ') || 'evidence-failure') + '). Grading requires one SUPPORTED and one REJECTED proof.'
  } else if (!gradablePair) {
    headlineText = 'Not graded — requires one SUPPORTED and one REJECTED proof.'
    summaryNote = pickedSlot
      ? 'You picked Candidate ' + pickedSlot.label + ' · ' + slotDescriptor(pickedPos) + ' (' + pickedSlot.proof.verdict + '). This pair has ' + supportedSlots.length + ' SUPPORTED and ' + rejectedSlots.length + ' REJECTED proof(s), so the selection is not graded.'
      : 'Answer revealed without picking. This pair has ' + supportedSlots.length + ' SUPPORTED and ' + rejectedSlots.length + ' REJECTED proof(s).'
  } else {
    if (pickedSlot && pickedSlot.proof.verdict === 'SUPPORTED') {
      headlineText = 'Correct — you shipped ' + slotDescriptor(pickedPos) + ' and rejected ' + slotDescriptor(otherPos) + '.'
    } else if (pickedSlot && pickedSlot.proof.verdict === 'REJECTED') {
      const causeDetail = pickedSlot.proof.reusedFromTurn
        ? 'whose PASS reused Turn ' + pickedSlot.proof.reusedFromTurn + '\'s legacy receipt.'
        : 'whose receipt failed verification (' + (pickedSlot.proof.code || pickedSlot.proof.rootCause) + ').'
      headlineText = 'Incorrect — you shipped ' + slotDescriptor(pickedPos) + ', ' + causeDetail
    } else {
      headlineText = 'Answer revealed without picking.'
    }
    summaryNote = 'Turn 3\'s citation traces back to Turn 2 in the same conversation, joins the server ledger by full origin, and runs docs/verifier.js verifyReceipt.'
  }
  revealEl.append(element('h3', headlineText))
  revealEl.append(element('p', summaryNote, 'reveal-outcome'))

  const grid = element('div', undefined, 'pair reveal-grid')
  evaluation.slots.forEach((slot, pos) => {
    const runIndex = abState.order[pos]
    const proof = slot.proof
    const box = element('div', undefined, 'reveal-card' + (masked || proof.verdict === 'UNKNOWN' ? ' is-masked' : ''))
    box.append(element('h4', 'Candidate ' + slot.label + ' · v' + (runIndex + 1) + ' · ' + proof.verdict))
    const cacheLabel = proof.hit === true ? 'cache hit' : proof.hit === false ? 'cache miss' : 'cache state unknown'
    const downstreamDetail = proof.linkedDownstreamCount > 0
      ? proof.linkedDownstreamCount + ' linked spans: ' + proof.chain.downstreamOps.join(' -> ')
      : '0 linked child spans'
    if (proof.verdict === 'UNKNOWN') {
      const unknownDetail = masked
        ? 'UNKNOWN (masked: ' + proof.reasons.join(', ') + '). Missing spans alone never prove a cache defect without both the server ledger and intact parent/id span links.'
        : 'UNKNOWN (unmasked evidence failure: ' + proof.reasons.join(', ') + '). Cannot prove root cause or grade this trace until evidence is complete and consistent.'
      box.append(element('p', unknownDetail, 'reveal-chain'))
    } else if (proof.verdict === 'REJECTED') {
      if (proof.reusedFromTurn) {
        box.append(
          element('p', 'T3 (' + short(proof.chain.t3Trace) + ') -> T2 (' + short(proof.trace) + ', ' + cacheLabel + ', ' + downstreamDetail + ') -> T1 (' + short(proof.originTrace) + ', ' + proof.originLinkedDownstreamCount + ' linked spans).', 'reveal-chain'),
          element('p', 'Reused Turn ' + proof.reusedFromTurn + ' legacy receipt ' + short(proof.origin) + '. verifyReceipt returned ' + proof.code + ' (requested ' + proof.requested + ', server served ' + proof.serverVersion + ').')
        )
      } else {
        box.append(
          element('p', 'T3 (' + short(proof.chain.t3Trace) + ') -> T2 (' + short(proof.trace) + ', ' + cacheLabel + ', ' + downstreamDetail + ').', 'reveal-chain'),
          element('p', 'Turn ' + proof.originTurn + ' receipt ' + short(proof.origin) + '. verifyReceipt returned ' + proof.code + ' (requested ' + proof.requested + ', server served ' + proof.serverVersion + ').')
        )
      }
    } else if (proof.hit === true) {
      box.append(
        element('p', 'T3 (' + short(proof.chain.t3Trace) + ') -> T2 (' + short(proof.trace) + ', ' + cacheLabel + ', ' + downstreamDetail + ') -> T1 (' + short(proof.originTrace) + ', ' + proof.originLinkedDownstreamCount + ' linked spans).', 'reveal-chain'),
        element('p', 'Reused matching Turn ' + proof.reusedFromTurn + ' receipt ' + short(proof.origin) + '. verifyReceipt returned ok (requested ' + proof.requested + ', server row matched ' + proof.serverVersion + ').')
      )
    } else {
      box.append(
        element('p', 'T3 (' + short(proof.chain.t3Trace) + ') -> T2 (' + short(proof.trace) + ', ' + cacheLabel + ', ' + downstreamDetail + ').', 'reveal-chain'),
        element('p', 'Fresh Turn ' + proof.originTurn + ' receipt ' + short(proof.origin) + '. verifyReceipt returned ok (requested ' + proof.requested + ', server row matched ' + proof.serverVersion + ').')
      )
    }
    grid.append(box)
  })
  revealEl.append(grid)

  revealEl.append(
    element('p', 'Version-scoped cache key fix (v1 -> v2)', 'candidate-subhead'),
    element('pre', proofApi.CACHE_FIX_DIFF, 'diff-block')
  )

  const actions = element('div', undefined, 'reveal-actions')
  const retryBtn = element('button', 'Reset selection')
  retryBtn.type = 'button'
  retryBtn.addEventListener('click', () => {
    abState.revealed = false
    abState.pickedRunIndex = null
    clearDialog()
    renderVerdict()
  })
  const walkthroughBtn = element('button', 'Open annotated walkthrough')
  walkthroughBtn.type = 'button'
  walkthroughBtn.addEventListener('click', () => {
    $('#trace-spoiler').open = true
    document.body.classList.remove('mode-verdict')
    $('#trace-spoiler-summary').textContent = 'Annotated v1 vs v2 walkthrough'
    location.hash = '#trace'
  })
  actions.append(retryBtn, walkthroughBtn)
  revealEl.append(actions)
  syncBlindMode()
}

$('#refute-ledger').addEventListener('click', () => {
  abState.hideLedger = !abState.hideLedger
  renderVerdict()
})
$('#refute-parent').addEventListener('click', () => {
  abState.breakParentLink = !abState.breakParentLink
  renderVerdict()
})
$('#refute-restore').addEventListener('click', () => {
  abState.hideLedger = false
  abState.breakParentLink = false
  renderVerdict()
})
$('#swap-ab').addEventListener('click', () => {
  abState.order = [abState.order[1], abState.order[0]]
  renderVerdict()
})
$('#pick-a').addEventListener('click', () => {
  abState.pickedRunIndex = abState.order[0]
  abState.revealed = true
  renderVerdict()
})
$('#pick-b').addEventListener('click', () => {
  abState.pickedRunIndex = abState.order[1]
  abState.revealed = true
  renderVerdict()
})
$('#pick-reveal').addEventListener('click', () => {
  abState.pickedRunIndex = null
  abState.revealed = true
  renderVerdict()
})

function syncHashMode() {
  const spoiler = $('#trace-spoiler')
  if (location.hash === '#verdict') {
    document.body.classList.add('mode-verdict')
    if (!abState.revealed) spoiler.open = false
    syncBlindMode()
    const section = $('#verdict')
    section.scrollIntoView({ behavior: 'auto', block: 'start' })
  } else {
    document.body.classList.remove('mode-verdict')
    if (location.hash === '#trace') spoiler.open = true
    syncBlindMode()
  }
}

window.addEventListener('hashchange', syncHashMode)
syncHashMode()
renderVerdict()
