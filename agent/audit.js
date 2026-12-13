import * as Sentry from '@sentry/node'
import { span, messages, issue } from '../telemetry.js'

const fields = {
  '2026-current': ['duration_ms'],
  '2024-legacy': ['duration_s','duration_ms']
}
export const route = '/v1/builds/42'
export const descriptions = {
  inspect_contract: 'Read required numeric fields for this client.',
  probe_endpoint: 'Fetch the build response for this client.',
  verify_schema: 'Check observed fields against requirements and cite their origin.'
}

export function verify(version, body) {
  const missing = fields[version].filter(key => !Number.isFinite(body[key]))
  return {pass:missing.length === 0, missing}
}

export function evidenceCache() {
  const cache = new Map()
  return async (path, version, request) => {
    const key = JSON.stringify(['GET',path,version])
    const saved = cache.get(key)
    if (saved?.served === version) return {...saved,hit:true}
    if (saved) cache.delete(key)
    const fresh = await request(version)
    if (fresh.served !== version) {
      issue()
      throw new Error('evidence version mismatch')
    }
    cache.set(key,fresh)
    return {...fresh,hit:false}
  }
}

function evidenceAttrs(e) {
  return {'contract.served_version':e.served,'cache.hit':e.hit,'evidence.origin_id':e.origin,
    'contract.has_duration_s':Object.hasOwn(e.body,'duration_s')}
}

export async function audit(versions, choose, request) {
  const lookup = evidenceCache()
  const turns = []
  let evidence
  for (const [index,version] of [...versions,versions[1]].entries()) {
    const question = index === 2 ? 'Which observed response justifies the last verdict?'
      : 'Audit build 42 for the ' + version + ' client. Does the response meet its contract?'
    const started = performance.now()
    const common = {'contract.requested_version':version,'audit.turn':index+1}
    const turn = await Sentry.startNewTrace(() => span('gen_ai.invoke_agent','invoke_agent ContractDrift',
      {...common,'gen_ai.input.messages':messages('user',question)}, async root => {
        let required = index === 2 ? fields[version] : null
        if (index !== 2) evidence = null
        const tools = []
        let result
        while (!result && tools.length < 5) {
          if (performance.now()-started > 90000) throw new Error('turn timeout')
          const args = {version,route}
          const name = await choose({question,args,required,evidence,common,tools:[...tools]})
          if (!Object.hasOwn(descriptions,name)) throw new Error('invalid tool')
          tools.push(name)
          await span('gen_ai.execute_tool','execute_tool '+name,{...common,
            'gen_ai.tool.name':name,'gen_ai.tool.description':descriptions[name],
            'gen_ai.tool.call.arguments':JSON.stringify(args)},async tool => {
            let output
            if (name === 'inspect_contract') output = required = fields[version]
            if (name === 'probe_endpoint') {
              output = evidence = await lookup(route,version,request)
              tool.setAttributes(evidenceAttrs(evidence))
            }
            if (name === 'verify_schema') {
              if (!required || !evidence) throw new Error('incomplete tool inputs')
              const {served,origin,hit,body} = evidence
              result = {version,served,origin,hit,body,...verify(version,body),mismatch:version!==served}
              output = result
              tool.setAttributes(evidenceAttrs(evidence))
            }
            tool.setAttribute('gen_ai.tool.call.result',JSON.stringify(output))
          })
        }
        if (!result) throw new Error('tool budget')
        const answer = (result.pass ? 'PASS' : 'FAIL missing '+result.missing.join(', ')) +
          ' for '+version+'. Receipt '+result.origin+' served '+result.served+' with '+
          JSON.stringify(result.body)+(result.mismatch ? '. Evidence version mismatch.' : '.')
        root.setAttributes({...evidenceAttrs(evidence),'gen_ai.output.messages':messages('assistant',answer)})
        return {...result,question,answer,tools,trace:root.spanContext().traceId}
      }))
    turns.push({...turn,ms:Math.round(performance.now()-started)})
  }
  return {turns}
}
