// The CLI supplies live fixture bodies from serve(). The browser takes the
// same two contracts from the archived server rows. All variants are synthetic.
globalThis.mutationCases = function * (serve) {
  const json = JSON.stringify
  const current = '2026-current'
  const legacy = '2024-legacy'
  // Each mutation changes one fact in an otherwise accepted pair. Raw tokens
  // are intentional: parsing these fixtures as JS numbers would erase drift.
  for (let i = 0; i < 32; i++) {
    const version = i % 2 ? current : legacy
    const wrong = i % 2 ? legacy : current
    const large = (9007199254740992n + BigInt(2 * i)).toString()
    const base = json(serve(version)).slice(1, -1)
    const depth = i + 1
    const nest = content => '{"steps":['.repeat(depth) + content + ']}'.repeat(depth)

    for (const shape of ['flat', 'nested']) {
      const origin = shape + '-' + i
      const payload = shape === 'flat'
        ? '{' + base + ',"count":' + large + ',"active":true}'
        : nest('{"build":{' + base + '},"a/b~":[null,' + large + ',1e-400,true],"__proto__":"ok"}')
      const reordered = shape === 'flat'
        ? '{"active":true,"count":' + large + '.0,' + base + '}'
        : nest('{"__proto__":"ok","a/b~":[null,' + large + '.0,10e-401,true],"build":{' + base + '}}')
      const row = '{"origin":' + json(origin) + ',"version":' + json(version) + ',"body":' + payload + '}'
      const head = { origin, requested: version, served: version }
      const receipt = (body, fields = {}) => json({ ...head, ...fields }).slice(0, -1) + ',"body":' + body + '}'
      const mutation = (text, code) => ({ shape, row, text, code })

      for (const sample of [payload, reordered.replace('12500', '1.2500e4')]) {
        yield mutation(receipt(sample), null)
      }
      yield mutation(receipt(payload, { origin: undefined }), 'invalid-origin')
      yield mutation(receipt(payload, { origin: origin + '-copy' }), 'unknown-origin')
      yield mutation(receipt(payload, { requested: wrong }), 'version-drift')
      yield mutation(receipt(payload, { served: wrong }), 'version-drift')
      yield mutation(receipt(payload, { served: wrong, requested: wrong }), 'version-drift')
      yield mutation(receipt(payload).replace('"origin"', '"ori\\u0067in":"spoof","origin"'), 'duplicate-key')
      yield mutation(receipt(payload.replace(large, String(BigInt(large) + 1n))), 'body-drift')
      yield mutation(receipt(payload.replace('12500', '12500.00000000000001')), 'body-drift')
      yield mutation(receipt(payload.replace('12500', '"12500"')), 'body-drift')
      yield mutation(receipt(payload.replace('true', 'false')), 'body-drift')
      if (shape === 'nested') {
        yield mutation(receipt(payload.replace('1e-400', '2e-400')), 'body-drift')
        yield mutation(receipt(payload.replace('null,' + large, large + ',null')), 'body-drift')
        yield mutation(receipt(payload.replace(',"__proto__":"ok"', '')), 'body-drift')
        yield mutation(receipt(payload.replace('[null,', '[null,null,')), 'body-drift')
      } else {
        yield mutation(receipt(payload.replace('"count"', '"counter"')), 'body-drift')
        yield mutation(receipt(payload.replace(',"active":true', '')), 'body-drift')
        yield mutation(receipt(payload.replace('true', '[]')), 'body-drift')
        yield mutation(receipt(payload.replace('true', 'true,"extra":null')), 'body-drift')
      }
    }
  }
}
