import test from 'node:test'
import assert from 'node:assert/strict'
import { audit, evidenceCache, verify } from '../agent/audit.js'
import { serve } from '../server/builds.js'

const current = '2026-current', legacy = '2024-legacy'
const route = '/v1/builds/42'
test('independent wire expectations and required numeric units', () => {
  assert.deepEqual(serve(current), {duration_ms:12500})
  assert.deepEqual(serve(legacy), {duration_s:12.5,duration_ms:12500})
  assert.deepEqual(verify(legacy, {duration_s:'12.5', duration_ms:12500}).missing, ['duration_s'])
  assert.equal(verify(current, {duration_ms:0}).pass, true)
  assert.throws(() => serve('unknown'))
})

test('cache never shares different routes', async () => {
  const lookup = evidenceCache()
  const request = async () => ({served:current, origin:crypto.randomUUID(), body:serve(current)})
  const a = await lookup(route,current,request)
  const b = await lookup(route+'1',current,request)
  assert.notEqual(a.origin,b.origin)
  assert.equal((await lookup(route,current,request)).origin,a.origin)
})

for (const versions of [[current,legacy],[legacy,current],[legacy,legacy]]) {
  test('offline replay ' + versions.join(' then '), async () => {
    const ledger = []
    const tools = ['probe_endpoint','inspect_contract','verify_schema',
                   'inspect_contract','probe_endpoint','verify_schema','verify_schema']
    const run = await audit(versions, async () => tools.shift(), async version => {
      ledger.push(version)
      return {served:version,origin:String(ledger.length),body:serve(version)}
    })
    assert.equal(run.turns.length,3)
    assert.equal(run.turns[0].tools[0],'probe_endpoint')
    assert.equal(run.turns[2].origin,run.turns[1].origin)
    assert.equal(run.turns[2].pass,run.turns[1].pass)
    assert.equal(run.turns[1].mismatch,run.turns[1].served !== versions[1])
    if (versions[0]===versions[1]) {
      assert.deepEqual(ledger,[legacy])
      assert.equal(run.turns[1].hit,true)
    }
  })
}
test('reject an unknown tool without a request',async () => {
  await assert.rejects(audit([current,legacy],async ()=>'other',assert.fail),/tool/)
})

test('reuse is scoped to client version and wrong fresh evidence cannot poison a retry',async () => {
  const lookup = evidenceCache()
  const calls = []
  const request = async served=>{
    calls.push(served)
    return {served,origin:String(calls.length),body:serve(served)}
  }
  const first = await lookup(route,current,request)
  await assert.rejects(lookup(route,legacy,()=>request(current)),/mismatch/)
  const second = await lookup(route,legacy,request)
  assert.notEqual(first.origin,second.origin)
  assert.equal(second.served,legacy)
  assert.deepEqual(second.body,{duration_s:12.5,duration_ms:12500})
  assert.equal((await lookup(route,legacy,request)).origin,second.origin)
  assert.equal((await lookup(route,current,request)).origin,first.origin)
  assert.equal(calls.length,3)
})
