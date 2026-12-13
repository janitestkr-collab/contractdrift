import { isDeepStrictEqual as equal } from 'node:util'

export function check({agent,server,turns,truth,calls,id,mode}) {
  const spans = [...agent.spans,...server.telemetry.spans]
  const byOp = op => spans.filter(s=>s.op===op)
  const requests = server.ledger.filter(r=>r.trace)
  const clients = byOp('http.client')
  const roots = byOp('gen_ai.invoke_agent')
  const models = byOp('gen_ai.chat')
  const tools = byOp('gen_ai.execute_tool')
  const linked = requests.length>0 && requests.length===clients.length &&
    requests.length===byOp('http.server').length && requests.every(r=>
      r.baggage && clients.some(c=>c.id===r.parent && c.trace===r.trace && r.origin===c.origin) &&
      byOp('http.server').some(s=>s.id===r.server && s.parent===r.parent && s.trace===r.trace) &&
      byOp('serialize').some(s=>s.parent===r.server && s.origin===r.origin))
  const titledInput = roots.length===3 && new Set(roots.map(s=>s.trace)).size===3 &&
    turns.every(t=>roots.some(r=>r.trace===t.trace && r.conversation===id && r.userMessage))
  const siblings = tools.length===turns.flatMap(t=>t.tools).length && models.length===calls.length &&
    (mode==='replay'||(models.length===tools.length && models.every((s,i)=>
      s.parent===tools[i].parent && s.end<=tools[i].start && roots.some(r=>r.id===s.parent) &&
      s.input===calls[i].prompt && s.output===calls[i].completion)))
  const receipts = turns.every(t=>requests.some(r=>r.origin===t.origin && r.version===t.served &&
    equal(t.body,r.body))) && turns.slice(0,2).every(t=>tools.some(s=>s.trace===t.trace &&
      s.origin===t.origin && s.hit===t.hit))
  const groundTruth = truth.length===2 && new Set(truth.map(r=>r.origin)).size===2 && truth.every((r,i)=>r.served===turns[i].version &&
    equal(r.body,r.served==='2024-legacy'?{duration_ms:12500,duration_s:12.5}:{duration_ms:12500}) &&
    server.ledger.some(row=>!row.trace && row.origin===r.origin))
  const delivery = [agent,server.telemetry].every(t=>t.flushed && t.deliveries.length &&
    t.deliveries.every(n=>mode==='send'?n>=200 && n<300:n==='local'))
  const issue = Boolean(agent.eventId)===turns.some(t=>t.mismatch)
  const parents = clients.every(c=>tools.some(s=>s.id===c.parent && s.trace===c.trace)) &&
    tools.every(s=>roots.some(r=>r.id===s.parent && r.trace===s.trace))
  const complete = turns.length===3 && turns[1].origin===turns[2].origin &&
    turns[1].pass===turns[2].pass && spans.every(s=>s.status==='ok') &&
    [...tools,...models].every(s=>s.conversation===id)
  const checks = {linked,titledInput,siblings,parents,receipts,groundTruth,issue,complete,delivery}
  return {...checks,valid:Object.values(checks).every(Boolean),
    correct:turns.slice(0,2).filter(t=>t.pass).length,
    supported:turns.slice(0,2).filter(t=>t.pass && !t.mismatch).length,
    redundant:turns.reduce((n,t)=>n+t.tools.length-new Set(t.tools).size,0)}
}
