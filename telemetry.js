import * as Sentry from '@sentry/node'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const user = {id:'audit-7f89'}
let conversation, reported = false
const spans = [], deliveries = []
let eventId

export function init(id, send) {
  conversation = id
  const {SENTRY_DSN:dsn} = parseEnv(readFileSync(process.env.AUDIT_ENV_FILE,'utf8'))
  if (!dsn || !/^https:\/\/[a-f0-9]+@[\w.-]+\.sentry\.io\/\d+$/i.test(dsn))
    throw new Error('check environment')
  Sentry.init({dsn,defaultIntegrations:false,tracesSampleRate:1,sendDefaultPii:false,
    sendClientReports:false,environment:'contract-lab',release:process.env.AUDIT_RELEASE,
    serverName:'contract-lab',traceLifecycle:'stream',
    beforeSendSpan(s) {
      const attrs = s.attributes
      for (const key of Object.keys(attrs)) {
        if (!/^(gen_ai\.|contract\.|audit\.|cache\.|evidence\.|http\.|user\.id$|sentry\.(op|origin|segment|environment|release|sample_rate|transaction|sdk|exclusive_time))/.test(key))
          delete attrs[key]
      }
      spans.push({trace:s.trace_id,id:s.span_id,parent:s.parent_span_id,op:attrs['sentry.op'],
        start:s.start_timestamp,end:s.end_timestamp,status:s.status,
        input:attrs['gen_ai.usage.input_tokens'],output:attrs['gen_ai.usage.output_tokens'],
        conversation:attrs['gen_ai.conversation.id'],origin:attrs['evidence.origin_id'],
        hit:attrs['cache.hit'],userMessage:attrs['gen_ai.input.messages']?.includes('"role":"user"')})
      return s
    },
    beforeSend(e) {
      return {event_id:e.event_id,timestamp:e.timestamp,platform:'node',message:e.message,
        user,fingerprint:e.fingerprint,level:'error',environment:'contract-lab',
        release:e.release,contexts:{trace:e.contexts?.trace}}
    },
    transport(options) {
      const network = send && Sentry.makeNodeTransport(options)
      return {
        flush:timeout=>network ? network.flush(timeout) : Promise.resolve(true),
        async send(envelope) {
          for (const [,item] of envelope[1]) if (item.sdk) delete item.sdk.packages
          const data = JSON.stringify(envelope[1])
          if (/https?:\/\/|[A-Z]:[\\/]|@|cookie|authorization|\/Users\//i.test(data)) {
            deliveries.push('blocked')
            return {}
          }
          if (!network) { deliveries.push('local'); return {} }
          try {
            const res = await network.send(envelope)
            deliveries.push(res.statusCode ?? 'dropped')
            return res
          } catch { deliveries.push('network error'); return {} }
        }
      }
    }})
  Sentry.setUser(user)
  Sentry.setConversationId(id)
}

export function span(op,name,attributes,fn) {
  const ai = op.startsWith('gen_ai.') ? {'gen_ai.agent.name':'ContractDrift',
    'gen_ai.operation.name':op.slice(7),'gen_ai.conversation.id':conversation} : {}
  return Sentry.startSpan({op,name,attributes:{...ai,...attributes}},async s => {
    try { return await fn(s) }
    catch (error) {
      s.setStatus({code:2,message:'internal_error'})
      s.setAttribute('error.type',op+'.failure')
      throw error
    }
  })
}

export function messages(role,content) {
  return JSON.stringify([{role,parts:[{type:'text',content}]}])
}
export function issue() {
  if (!conversation || reported) return
  reported = true
  eventId = Sentry.captureEvent({level:'error',message:'ContractDrift evidence version mismatch',
    fingerprint:['contractdrift','evidence-version-mismatch']})
}
export async function finish() {
  const flushed = await Sentry.flush(5000)
  return {flushed,deliveries,spans,eventId}
}
