import { createServer } from 'node:http'
import * as Sentry from '@sentry/node'
import { init, span, finish } from '../telemetry.js'
import { serve } from './builds.js'

const [id,mode] = process.argv.slice(2)
if (id) init(id,mode==='send')
const ledger = []
const server = createServer(async (req,res) => {
  if (req.method!=='GET' || !/^\/v1\/builds\/\d+$/.test(req.url)) return res.writeHead(404).end()
  const version = req.headers['x-client-contract']
  if (!['2026-current','2024-legacy'].includes(version)) return res.writeHead(400).end()
  const origin = crypto.randomUUID()
  const body = serve(version)
  const attrs = {'http.request.method':'GET','http.route':'/v1/builds/:id',
    'contract.requested_version':version,'contract.served_version':version,
    'evidence.origin_id':origin,'contract.has_duration_s':Object.hasOwn(body,'duration_s')}
  const sentryTrace = req.headers['sentry-trace'], baggage = req.headers.baggage
  const respond = async s => {
    ledger.push({origin,version,body,trace:s?.spanContext().traceId,server:s?.spanContext().spanId,
      parent:sentryTrace?.split('-')[1],baggage:Boolean(baggage)})
    const json = s ? await span('serialize','Serialize build',attrs,()=>JSON.stringify(body)) : JSON.stringify(body)
    res.writeHead(200,{'content-type':'application/json','x-served-contract':version,'x-origin-id':origin}).end(json)
  }
  if (!sentryTrace) return respond()
  await Sentry.continueTrace({sentryTrace,baggage},()=>span('http.server','GET /v1/builds/:id',attrs,respond))
})
server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port}))
process.once('message',()=>server.close(async ()=>{
  process.send({ledger,telemetry:await finish()})
  process.disconnect()
}))
process.on('disconnect',()=>server.close())
