import test from 'node:test'
import assert from 'node:assert/strict'
import { check } from '../agent/validation.js'

test('empty truth, missing issue, and unmatched metadata must fail proof',()=>{
  const telemetry = {spans:[],flushed:true,deliveries:[200]}
  const result = check({agent:telemetry,server:{telemetry,ledger:[]},truth:[],calls:[],mode:'send',
    turns:[{mismatch:true,tools:[]},{tools:[]},{tools:[]}]})
  assert.equal(result.groundTruth,false)
  assert.equal(result.issue,false)
  assert.equal(result.valid,false)
})
