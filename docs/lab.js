'use strict'

const runs = globalThis.reverseRuns
const $ = selector => document.querySelector(selector)
const pretty = value => JSON.stringify(value, null, 2)
const short = id => id.slice(0, 8)
const ms = s => (s.end - s.start) * 1000
const duration = s => ms(s).toFixed(3) + ' ms'
const reasons = [
  'Both audits start cold. Each server response supplies duration_s and duration_ms for the legacy client.',
  'Both said PASS. Legacy already had duration_ms, so v1 passed the field check despite a version warning. The v2 cache keys on the client contract and checks the served version, forcing a fresh GET here.',
  'Neither agent made another GET. The v1 citation repeats the legacy receipt from Turn 1. Only v2 cites a response served for the current client.'
]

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
  return turn.tools[turn.spans.filter(s => s.op === span.op).indexOf(span)]
}

function inspect(version, index, span) {
  const turn = runs[version].turns[index]
  $('#span-title').textContent = 'v' + (version + 1) + ' / ' + label(turn, span)
  $('#timing').textContent = 'Turn ' + (index + 1) + '  /  ' + duration(span) + '  /  starts +' +
    ((span.start - turn.spans[0].start) * 1000).toFixed(3) + ' ms'
  $('#context').textContent = index === 1 ? reasons[1] : reasons[index] + ' ' + reasons[1]
  $('#attributes').textContent = pretty(span)
  const { question, answer, version: requested, served, origin, hit, mismatch, body } = turn
  $('#evidence').textContent = pretty({ question, answer, requested, served, origin, hit, mismatch, body })
  $('dialog').showModal()
  $('dialog').scrollTop = 0
}

// Both probes start at x = 0. Labels carry the measured duration, so
// sub-millisecond spans need no artificial minimum bar.
function spanButton(version, index, span, scale) {
  const turn = runs[version].turns[index]
  const name = label(turn, span)
  const button = element('button', undefined, 'span')
  button.type = 'button'
  button.setAttribute('aria-label', 'Inspect v' + (version + 1) + ' ' + name + ', ' + duration(span))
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
  button.addEventListener('click', () => inspect(version, index, span))
  return button
}

function renderTurn(index) {
  select('#turns', index)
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
  $('#bookends').append(block)
}
for (const run of runs) {
  $('#sources').append(element('pre', run.file + '\nRevision ' + run.revision + '\nSHA-256 ' + run.sha256))
}
bind('#turns', renderTurn)
renderTurn(1)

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
  $('#verdict').textContent = result.ok ? 'Pass' : 'Rejected'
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
  select('#presets', index)
  const run = runs[index === 1 ? 0 : 1]
  const turn = run.turns[1]
  const { origin, version, body } = run.ledger.find(r => r.origin === turn.origin)
  expected = { origin, version, body }
  if (index === 2) {
    expected = { origin: 'sample-42', version, body: { builds: [{ metrics: body }] } }
  }
  const client = matching()
  if (index === 1) client.requested = turn.version
  if (index === 2) client.body.builds[0].metrics.duration_ms++
  if (index === 3) delete client.origin
  $('#fixture').textContent = [
    'Captured v2 receipt from Turn 2', 'Captured v1 reuse from Turn 2',
    'Synthetic nested build', 'Edited v2 receipt without its origin'
  ][index]
  $('#expected').textContent = pretty(expected)
  input.value = pretty(client)
  check()
}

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
loadPreset(0)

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
