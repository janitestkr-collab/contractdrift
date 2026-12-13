import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { localModel } from '../agent/model.js'

test('offline child serves independent contracts on one URL and records both', async t => {
  const child = fork(new URL('../server/api.js',import.meta.url),[],{silent:true,
    env:{...process.env,AUDIT_ENV_FILE:''}})
  t.after(()=>child.kill())
  const ready = await Promise.race([once(child,'message'),once(child,'exit')])
  assert.ok(ready[0]?.port,'server should start offline without credentials')
  const url = 'http://127.0.0.1:'+ready[0].port+'/v1/builds/42'
  assert.equal((await fetch(url)).status,400)
  const ids = []
  for (const [version,expected] of [
    ['2026-current',{duration_ms:12500}],['2024-legacy',{duration_ms:12500,duration_s:12.5}]
  ]) {
    const res = await fetch(url,{headers:{'X-Client-Contract':version}})
    assert.equal(res.headers.get('x-served-contract'),version)
    assert.deepEqual(await res.json(),expected)
    ids.push(res.headers.get('x-origin-id'))
  }
  assert.notEqual(ids[0],ids[1])
  const done = once(child,'message')
  child.send('finish')
  const [{ledger}] = await done
  assert.deepEqual(ledger.map(r=>r.origin),ids)
})

test('offline OpenAI-compatible fixture uses actual usage and fails closed on missing counts', async t => {
  const calls = []
  const choose = localModel(calls)
  const state = {question:'Audit build 42',common:{'audit.turn':1},tools:[]}
  let usage = {prompt_tokens:73,completion_tokens:8}
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(new URL(url).hostname,'127.0.0.1')
    const {model} = JSON.parse(options.body)
    return Response.json({model,usage,choices:[{finish_reason:'stop',
      message:{content:JSON.stringify({tool:'probe_endpoint'})}}]})
  })
  assert.equal(await choose(state),'probe_endpoint')
  assert.deepEqual(calls,[{turn:1,tool:'probe_endpoint',prompt:73,completion:8}])
  usage={}
  await assert.rejects(choose(state),/usage/)
  assert.equal(calls.length,1)
})
