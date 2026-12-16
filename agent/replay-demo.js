import { fork } from 'node:child_process'
import { once } from 'node:events'
import { audit, verify, route } from './audit.js'
import { canonicalize } from './verify-ledger.js'

const CURRENT = '2026-current'
const LEGACY = '2024-legacy'

const REQUIRED_FIELDS = {
  [CURRENT]: ['duration_ms'],
  [LEGACY]: ['duration_s', 'duration_ms']
}

const SCENARIOS = [
  { name: 'forward', versions: [CURRENT, LEGACY] },
  { name: 'reverse', versions: [LEGACY, CURRENT] },
  { name: 'same', versions: [LEGACY, LEGACY] }
]

const DETERMINISTIC_TOOLS = [
  'inspect_contract', 'probe_endpoint', 'verify_schema',
  'inspect_contract', 'probe_endpoint', 'verify_schema',
  'verify_schema'
]

function v1RouteOnlyCache() {
  const cache = new Map()
  return async (path, version, request) => {
    const key = 'GET ' + path
    const saved = cache.get(key)
    if (saved) return { ...saved, hit: true }
    const fresh = await request(version)
    cache.set(key, fresh)
    return { ...fresh, hit: false }
  }
}

async function runV1Baseline(versions, request) {
  const lookup = v1RouteOnlyCache()
  const queue = [...DETERMINISTIC_TOOLS]
  const turns = []
  let evidence = null
  for (const [index, version] of [...versions, versions[1]].entries()) {
    const tools = []
    let required = index === 2 ? REQUIRED_FIELDS[version] : null
    if (index !== 2) evidence = null
    let result = null
    while (!result && queue.length) {
      const name = queue.shift()
      tools.push(name)
      if (name === 'inspect_contract') {
        required = REQUIRED_FIELDS[version]
      }
      if (name === 'probe_endpoint') {
        evidence = await lookup(route, version, request)
      }
      if (name === 'verify_schema') {
        if (!required || !evidence) throw new Error('incomplete tool inputs')
        const { served, origin, hit, body } = evidence
        result = {
          version, served, origin, hit, body,
          ...verify(version, body),
          mismatch: version !== served
        }
      }
    }
    const answer = (result.pass ? 'PASS' : 'FAIL missing ' + result.missing.join(', ')) +
      ' for ' + version + '. Receipt ' + result.origin + ' served ' + result.served +
      ' with ' + JSON.stringify(result.body) +
      (result.mismatch ? '. Evidence version mismatch.' : '.')
    turns.push({ ...result, tools, answer })
  }
  return { turns }
}

function canonicalBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Invalid response body in ledger reconciliation')
  }
  return canonicalize(JSON.stringify(body))
}

function reconcileLedger(ledger, probeRecords, truthRecords) {
  const expected = [...probeRecords, ...truthRecords]
  if (expected.length !== 20) {
    throw new Error(`Expected 20 HTTP records (8 probe + 12 truth), observed ${expected.length}`)
  }
  if (probeRecords.length !== 8) {
    throw new Error(`Expected 8 probe records, observed ${probeRecords.length}`)
  }
  if (truthRecords.length !== 12) {
    throw new Error(`Expected 12 truth records, observed ${truthRecords.length}`)
  }
  if (ledger.length !== expected.length) {
    throw new Error(`Server ledger row count mismatch: expected ${expected.length}, got ${ledger.length}`)
  }

  const ledgerByOrigin = new Map()
  for (const row of ledger) {
    if (!row.origin || typeof row.origin !== 'string') {
      throw new Error('Server ledger row missing origin ID')
    }
    if (ledgerByOrigin.has(row.origin)) {
      throw new Error(`Duplicate origin ID in server ledger: ${row.origin}`)
    }
    ledgerByOrigin.set(row.origin, row)
  }

  const seenExpectedOrigins = new Set()
  for (const rec of expected) {
    if (!rec.origin || typeof rec.origin !== 'string') {
      throw new Error(`Client ${rec.kind} record missing origin ID`)
    }
    if (seenExpectedOrigins.has(rec.origin)) {
      throw new Error(`Duplicate origin ID observed across client HTTP responses: ${rec.origin}`)
    }
    seenExpectedOrigins.add(rec.origin)

    const row = ledgerByOrigin.get(rec.origin)
    if (!row) {
      throw new Error(`Client ${rec.kind} origin ${rec.origin} missing from server ledger`)
    }
    if (row.version !== rec.requested || row.version !== rec.served) {
      throw new Error(
        `Version mismatch for origin ${rec.origin}: ledger=${row.version}, requested=${rec.requested}, served=${rec.served}`
      )
    }
    if (canonicalBody(row.body) !== canonicalBody(rec.body)) {
      throw new Error(
        `Body mismatch for origin ${rec.origin}: ledger=${canonicalBody(row.body)}, observed=${canonicalBody(rec.body)}`
      )
    }
  }

  if (seenExpectedOrigins.size !== ledgerByOrigin.size) {
    throw new Error(`Unreconciled ledger rows: expected ${seenExpectedOrigins.size}, ledger ${ledgerByOrigin.size}`)
  }

  return {
    totalVerified: ledger.length,
    probeVerified: probeRecords.length,
    truthVerified: truthRecords.length,
    ledgerByOrigin
  }
}

function assertTurnReconciliation(runs, ledgerByOrigin, label) {
  for (const rec of runs) {
    for (const [idx, turn] of rec.turns.entries()) {
      const row = ledgerByOrigin.get(turn.origin)
      if (!row) {
        throw new Error(`${label} ${rec.scenario} Turn ${idx + 1} origin ${turn.origin} missing from server ledger`)
      }
      if (row.version !== turn.served) {
        throw new Error(`${label} ${rec.scenario} Turn ${idx + 1} served version ${turn.served} != ledger ${row.version}`)
      }
      if (canonicalBody(row.body) !== canonicalBody(turn.body)) {
        throw new Error(`${label} ${rec.scenario} Turn ${idx + 1} body != ledger body for ${turn.origin}`)
      }
    }
  }
}

function summarizePass(results) {
  let correct = 0
  let supported = 0
  let unsupported = 0
  let gets = 0
  let runsWithMismatches = 0
  const getsByScenario = {}
  const unsupportedByScenario = {}
  for (const r of results) {
    correct += r.correct
    supported += r.supported
    unsupported += r.unsupported
    gets += r.gets
    getsByScenario[r.scenario] = r.gets
    unsupportedByScenario[r.scenario] = r.unsupported
    if (r.turns.some(t => t.mismatch)) runsWithMismatches += 1
  }
  const getBreakdown = results.map(r => r.gets).join('/')
  return {
    correct,
    supported,
    unsupported,
    gets,
    getBreakdown,
    getsByScenario,
    unsupportedByScenario,
    runsWithMismatches
  }
}

function printScenario(label, rec) {
  console.log(`\n[${label}] scenario=${rec.scenario} (${rec.versions.join(' -> ')})`)
  console.log(`  conversation_id : ${rec.conversationId}`)
  for (const [idx, turn] of rec.turns.entries()) {
    const cacheTag = idx === 2
      ? 'citation'
      : (turn.hit ? 'CACHE HIT (0 HTTP)' : 'CACHE MISS (local HTTP GET)')
    const status = turn.pass
      ? (turn.mismatch ? 'PASS [UNSUPPORTED - Evidence version mismatch]' : 'PASS [SUPPORTED]')
      : 'FAIL [MISSING ' + turn.missing.join(', ') + ']'
    console.log(`  Turn ${idx + 1} (${turn.version}) | tools: ${turn.tools.join(' -> ')}`)
    console.log(`    ${cacheTag} | served=${turn.served} | origin=${turn.origin.slice(0, 8)} | ${status}`)
  }
  console.log(`  result : correct=${rec.correct}/2  supported=${rec.supported}/2  unsupported=${rec.unsupported}  probe_gets=${rec.gets}`)
}

async function main() {
  const jsonMode = process.argv.includes('--json')
  const child = fork(new URL('../server/api.js', import.meta.url), [], {
    silent: true,
    env: { ...process.env, AUDIT_ENV_FILE: '', SENTRY_DSN: '' }
  })

  try {
    const [ready] = await once(child, 'message', { signal: AbortSignal.timeout(10000) })
    const port = ready.port
    const url = `http://127.0.0.1:${port}${route}`

    const probeRecords = []
    const truthRecords = []

    const httpGet = async (version, meta) => {
      const res = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { 'X-Client-Contract': version }
      })
      if (!res.ok) throw new Error('API HTTP ' + res.status)
      // Keep the existing JS object API, but reject ambiguous keys and lossy
      // conversions before the wire evidence can enter the replay ledger.
      const raw = await res.text()
      const exact = canonicalize(raw)
      const body = JSON.parse(raw)
      if (canonicalBody(body) !== exact) throw new Error('Lossy response body')
      const record = {
        served: res.headers.get('x-served-contract'),
        origin: res.headers.get('x-origin-id'),
        body
      }
      const ledgerEntry = { ...meta, requested: version, ...record }
      if (meta.kind === 'probe') probeRecords.push(ledgerEntry)
      else truthRecords.push(ledgerEntry)
      return record
    }

    if (!jsonMode) {
      console.log('=== ContractDrift Deterministic Offline Check (npm run replay — no LLM) ===')
      console.log(`Forked server/api.js listening on 127.0.0.1:${port} (local HTTP) | telemetry off`)
    }

    const v1Runs = []
    for (const sc of SCENARIOS) {
      let gets = 0
      const conversationId = crypto.randomUUID()
      const run = await runV1Baseline(sc.versions, async version => {
        gets += 1
        return httpGet(version, { kind: 'probe', revision: 'v1', scenario: sc.name })
      })
      const truth = await Promise.all(
        sc.versions.map((v, idx) => httpGet(v, { kind: 'truth', revision: 'v1', scenario: sc.name, truthIndex: idx }))
      )
      const correct = run.turns.slice(0, 2).filter((t, i) => t.pass === verify(sc.versions[i], truth[i].body).pass).length
      const supported = run.turns.slice(0, 2).filter(t => t.pass && !t.mismatch).length
      const unsupported = 2 - supported
      const rec = { scenario: sc.name, versions: sc.versions, conversationId, turns: run.turns, truth, correct, supported, unsupported, gets }
      v1Runs.push(rec)
      if (!jsonMode) printScenario('v1 route-only baseline', rec)
    }

    const v2Runs = []
    for (const sc of SCENARIOS) {
      let gets = 0
      const conversationId = crypto.randomUUID()
      const queue = [...DETERMINISTIC_TOOLS]
      const run = await audit(sc.versions, async () => queue.shift(), async version => {
        gets += 1
        return httpGet(version, { kind: 'probe', revision: 'v2', scenario: sc.name })
      })
      const truth = await Promise.all(
        sc.versions.map((v, idx) => httpGet(v, { kind: 'truth', revision: 'v2', scenario: sc.name, truthIndex: idx }))
      )
      const correct = run.turns.slice(0, 2).filter((t, i) => t.pass === verify(sc.versions[i], truth[i].body).pass).length
      const supported = run.turns.slice(0, 2).filter(t => t.pass && !t.mismatch).length
      const unsupported = 2 - supported
      const rec = { scenario: sc.name, versions: sc.versions, conversationId, turns: run.turns, truth, correct, supported, unsupported, gets }
      v2Runs.push(rec)
      if (!jsonMode) printScenario('v2 contract-scoped HEAD', rec)
    }

    const closing = once(child, 'message', { signal: AbortSignal.timeout(10000) })
    child.send('finish')
    const [{ ledger }] = await closing

    const reconciled = reconcileLedger(ledger, probeRecords, truthRecords)
    assertTurnReconciliation(v1Runs, reconciled.ledgerByOrigin, 'v1')
    assertTurnReconciliation(v2Runs, reconciled.ledgerByOrigin, 'v2')

    const v1Sum = summarizePass(v1Runs)
    const v2Sum = summarizePass(v2Runs)

    if (v1Sum.getBreakdown !== '1/1/1' || v1Sum.gets !== 3) {
      throw new Error(`Unexpected v1 probe GETs: ${v1Sum.gets} (${v1Sum.getBreakdown})`)
    }
    if (v2Sum.getBreakdown !== '2/2/1' || v2Sum.gets !== 5) {
      throw new Error(`Unexpected v2 probe GETs: ${v2Sum.gets} (${v2Sum.getBreakdown})`)
    }
    if (v1Sum.correct !== 5 || v2Sum.correct !== 6) {
      throw new Error(`Unexpected correct totals: v1=${v1Sum.correct}, v2=${v2Sum.correct}`)
    }
    if (v1Sum.supported !== 4 || v2Sum.supported !== 6) {
      throw new Error(`Unexpected supported totals: v1=${v1Sum.supported}, v2=${v2Sum.supported}`)
    }
    if (
      v1Sum.unsupportedByScenario.forward !== 1 ||
      v1Sum.unsupportedByScenario.reverse !== 1 ||
      v1Sum.unsupportedByScenario.same !== 0
    ) {
      throw new Error(`Unexpected v1 unsupported breakdown: ${JSON.stringify(v1Sum.unsupportedByScenario)}`)
    }
    if (
      v2Sum.unsupportedByScenario.forward !== 0 ||
      v2Sum.unsupportedByScenario.reverse !== 0 ||
      v2Sum.unsupportedByScenario.same !== 0
    ) {
      throw new Error(`Unexpected v2 unsupported breakdown: ${JSON.stringify(v2Sum.unsupportedByScenario)}`)
    }
    if (v1Sum.runsWithMismatches !== 2 || v2Sum.runsWithMismatches !== 0) {
      throw new Error(`Unexpected runs with mismatches: v1=${v1Sum.runsWithMismatches}, v2=${v2Sum.runsWithMismatches}`)
    }

    if (jsonMode) {
      console.log(JSON.stringify({
        v1: v1Sum,
        v2: v2Sum,
        reconciliation: {
          totalLedgerRows: reconciled.totalVerified,
          probeRows: reconciled.probeVerified,
          truthRows: reconciled.truthVerified
        },
        v1Runs,
        v2Runs
      }, null, 2))
    } else {
      console.log('\n=== Deterministic Offline Summary (Real Forked server/api.js, local HTTP, no LLM) ===')
      console.log(`v1 route-only baseline : Correct ${v1Sum.correct}/6 | Supported ${v1Sum.supported}/6 | Runs with mismatches ${v1Sum.runsWithMismatches} | Probe GETs ${v1Sum.gets} (${v1Sum.getBreakdown})`)
      console.log(`v2 contract-scoped HEAD: Correct ${v2Sum.correct}/6 | Supported ${v2Sum.supported}/6 | Runs with mismatches ${v2Sum.runsWithMismatches} | Probe GETs ${v2Sum.gets} (${v2Sum.getBreakdown})`)
      console.log(`Supported: ${v1Sum.supported}/6 -> ${v2Sum.supported}/6 | Runs with mismatches: ${v1Sum.runsWithMismatches} -> ${v2Sum.runsWithMismatches}`)
      console.log(`1-to-1 Ledger Verified : ${reconciled.totalVerified} distinct rows (${reconciled.probeVerified} probe + ${reconciled.truthVerified} truth) — origin, version & body matched`)
    }
  } finally {
    if (!child.killed && child.connected) child.kill()
  }
}

main().catch(err => {
  console.error('Replay failed:', err.message)
  process.exitCode = 1
})
