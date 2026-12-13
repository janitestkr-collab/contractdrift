import { descriptions } from './audit.js'
import { span, messages } from '../telemetry.js'

const model = 'qwen2.5-1.5b-instruct-q4_k_m'
const system = 'Choose one available tool. Read requirements with inspect_contract, fetch evidence with probe_endpoint, or check both with verify_schema.'
const names = Object.keys(descriptions)
const definitions = names.map(name => ({type:'function',name,description:descriptions[name],
  parameters:{type:'object',properties:{version:{type:'string'},route:{type:'string'}}}}))

export function localModel(calls) {
  return async ({question,args,required,evidence,common,tools}) => {
    const available = names.filter(name => {
      if (name === 'inspect_contract') return !required
      if (name === 'probe_endpoint') return !evidence
      return required && evidence
    })
    const input = question + '\n' + JSON.stringify({args,required,evidence,completed:tools}) +
      '\nNext tool? '+available.join(', ')
    return span('gen_ai.chat','chat '+model,{...common,'gen_ai.provider.name':'llama.cpp',
      'gen_ai.request.model':model,'gen_ai.input.messages':messages('user',input),
      'gen_ai.system_instructions':JSON.stringify([{type:'text',content:system}]),
      'gen_ai.tool.definitions':JSON.stringify(definitions.filter(d=>available.includes(d.name)))},async chat => {
      const response = await fetch('http://127.0.0.1:11435/v1/chat/completions',{
        method:'POST',headers:{'content-type':'application/json'},redirect:'error',
        signal:AbortSignal.timeout(30000),body:JSON.stringify({
          model,temperature:0,seed:42,max_tokens:24,cache_prompt:false,
          messages:[{role:'system',content:system},{role:'user',content:input}],
          response_format:{type:'json_schema',json_schema:{name:'action',strict:true,
            schema:{type:'object',properties:{tool:{type:'string',enum:available}},
              required:['tool'],additionalProperties:false}}}
        })})
      if (!response.ok) throw new Error('local inference HTTP '+response.status)
      const {model:actual,choices,usage} = await response.json()
      const {prompt_tokens:prompt,completion_tokens:completion} = usage
      if (actual !== model || ![prompt,completion].every(n=>Number.isInteger(n)&&n>0))
        throw new Error('model or usage not verified')
      const tool = JSON.parse(choices[0].message.content).tool
      if (!available.includes(tool)) throw new Error('unknown model tool')
      calls.push({turn:common['audit.turn'],tool,prompt,completion})
      chat.setAttributes({'gen_ai.response.model':actual,
        'gen_ai.response.finish_reasons':JSON.stringify([choices[0].finish_reason]),
        'gen_ai.output.messages':messages('assistant',JSON.stringify({tool})),
        'gen_ai.usage.input_tokens':prompt,'gen_ai.usage.output_tokens':completion,
        'gen_ai.usage.total_tokens':prompt+completion,'gen_ai.cost.total_tokens':0})
      return tool
    })
  }
}
