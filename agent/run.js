import { fork, execFileSync } from 'node:child_process'
import { once } from 'node:events'

import * as Sentry from '@sentry/node'
import { init,span,finish } from '../telemetry.js'
import { audit,route } from './audit.js'
import { localModel } from './model.js'
import { check } from './validation.js'

const current='2026-current', legacy='2024-legacy'
const [scenario='forward',mode='local'] = process.argv.slice(2)
const versions = {forward:[current,legacy],reverse:[legacy,current],same:[legacy,legacy]}[scenario]
const id = crypto.randomUUID()
const calls = []
async function main() {
  if (!Array.isArray(versions) || !['local','send','replay'].includes(mode)) throw new Error('arguments')
  const revision = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
  process.env.AUDIT_RELEASE = 'contractdrift-'+revision
  init(id,mode==='send')
  const child = fork(new URL('../server/api.js',import.meta.url),[id,mode],{silent:true})
  const next = async () => {
    const [msg] = await once(child,'message',{signal:AbortSignal.timeout(15000)})
    return msg
  }
  const report = {scenario,mode,revision,id,calls}
  try {
    const {port} = await next()
    const get = async (version,headers={}) => {
      const res = await fetch('http://127.0.0.1:'+port+route,{redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{...headers,'X-Client-Contract':version}})
      if (!res.ok) throw new Error('API response')
      return {served:res.headers.get('x-served-contract'),origin:res.headers.get('x-origin-id'),body:await res.json()}
    }
    const probe = version => span('http.client','GET /v1/builds/:id',
      {'http.request.method':'GET','contract.requested_version':version},async s=>{
        const response = await get(version,Sentry.getTraceData())
        s.setAttributes({'contract.served_version':response.served,'evidence.origin_id':response.origin,
          'http.response.status_code':200})
        return response
      })
    const replay = ['inspect_contract','probe_endpoint','verify_schema','probe_endpoint',
      'inspect_contract','verify_schema','verify_schema']
    const start = performance.now()
    const run = await audit(versions,mode==='replay'?async()=>replay.shift():localModel(calls),probe)
    report.ms = Math.round(performance.now()-start)
    report.turns = run.turns
    report.truth = await Promise.all(versions.map(v=>get(v)))
  } catch (e) {
    report.failure = /^(incomplete tool inputs|tool budget|turn timeout|local inference HTTP \d+|model or usage not verified|unknown model tool)$/.test(e.message) ? e.message : 'request or structured response failed'
    process.exitCode = 1
  } finally {
    const closing = next()
    child.send('finish')
    report.server = await closing
    report.agent = await finish()
    if (report.turns) {
      report.checks = check(report)
      if (!report.checks.valid) process.exitCode = 1
    }
    console.log(JSON.stringify(report))
  }
}
main().catch(()=>{console.error('Audit interrupted. Check local configuration and services.');process.exitCode=1})
