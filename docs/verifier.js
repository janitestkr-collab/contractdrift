// One dependency-free implementation for a file:// page and Node. Take raw
// JSON so neither duplicate keys nor large decimals disappear in JSON.parse.
globalThis.ContractDrift = (() => {
  'use strict'
  const fail = (code, path = '', detail = '') => {
    throw Object.assign(new Error(code), { code, path, detail })
  }
  const pointer = (path, key) => path + '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')

  // A decimal is an integer coefficient times a power of ten. Never expand
  // exponents or round through binary64. Both signs of zero compare equal.
  class Decimal {
    constructor(token) {
      const [, sign, whole, fraction = '', exponent = '0'] =
        /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token)
      if (exponent.length > 128) fail('exponent-limit')
      const digits = (whole + fraction).replace(/^0+/, '')
      let n = digits.length
      while (n && digits[n - 1] === '0') n--
      const power = BigInt(exponent) + BigInt(digits.length - n - fraction.length)
      if (n && String(power).length > 128) fail('exponent-limit')
      this.value = n ? sign + digits.slice(0, n) + (power ? 'e' + power : '') : '0'
    }
  }

  function parse(text) {
    if (typeof text !== 'string') fail('raw-json-required')
    if (text.length > 1048576) fail('size-limit')
    let pos = 0
    const atom = /true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?/y
    const space = /[ \n\r\t]*/y
    function peek() {
      space.lastIndex = pos
      space.exec(text)
      pos = space.lastIndex
      return text[pos]
    }
    function string() {
      const start = pos++
      while (pos < text.length) {
        const ch = text[pos++]
        if (ch === '\\') pos++
        if (ch === '"') {
          try {
            return JSON.parse(text.slice(start, pos))
          } catch { break }
        }
      }
      fail('invalid-json')
    }
    function read(depth) {
      if (depth > 256) fail('depth-limit')
      const ch = peek()
      if (ch === '"') return string()
      if (ch === '{' || ch === '[') {
        const object = ch === '{'
        const close = object ? '}' : ']'
        const result = object ? new Map() : []
        pos++
        if (peek() !== close) {
          while (true) {
            if (object) {
              if (peek() !== '"') fail('invalid-json')
              const key = string()
              if (result.has(key)) fail('duplicate-key')
              if (peek() !== ':') fail('invalid-json')
              pos++
              result.set(key, read(depth + 1))
            } else {
              result.push(read(depth + 1))
            }
            if (peek() === close) break
            if (text[pos++] !== ',') fail('invalid-json')
          }
        }
        pos++
        return result
      }
      atom.lastIndex = pos
      const match = atom.exec(text)
      if (!match) fail('invalid-json')
      pos = atom.lastIndex
      return /[tfn]/.test(ch) ? JSON.parse(match[0]) : new Decimal(match[0])
    }
    const value = read(0)
    if (peek() !== undefined) fail('invalid-json')
    return value
  }

  function encode(value) {
    if (value instanceof Map) {
      return '{' + [...value.keys()].sort().map(key =>
        JSON.stringify(key) + ':' + encode(value.get(key))).join(',') + '}'
    }
    if (Array.isArray(value)) return '[' + value.map(encode).join(',') + ']'
    if (value instanceof Decimal) return value.value
    return JSON.stringify(value)
  }

  function compare(a, b, path) {
    if (a instanceof Map && b instanceof Map) {
      for (const key of [...new Set([...a.keys(), ...b.keys()])].sort()) {
        compare(a.get(key), b.get(key), pointer(path, key))
      }
    } else if (Array.isArray(a) && Array.isArray(b)) {
      for (let i = 0; i < Math.max(a.length, b.length); i++) compare(a[i], b[i], pointer(path, i))
    } else if (encode(a) !== encode(b)) {
      fail('body-drift', path, a === undefined ? 'added' : b === undefined ? 'missing' : 'changed')
    }
  }

  function field(row, name, path) {
    if (!(row instanceof Map)) fail('invalid-row', path)
    const value = row.get(name)
    if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
      fail('invalid-' + name, pointer(path, name))
    }
    return value
  }

  function reconcile(ledger, receipts, single) {
    if (!Array.isArray(ledger) || !Array.isArray(receipts) || !ledger.length ||
        ledger.length !== receipts.length) fail('row-count')
    const rows = new Map()
    const seen = new Set()
    for (const [i, row] of ledger.entries()) {
      const path = single ? '' : '/ledger/' + i
      const origin = field(row, 'origin', path)
      if (rows.has(origin)) fail('duplicate-origin', path + '/origin')
      field(row, 'version', path)
      if (!row.has('body')) fail('missing-body', path + '/body')
      rows.set(origin, row)
    }
    for (const [i, receipt] of receipts.entries()) {
      const path = single ? '' : '/receipts/' + i
      const origin = field(receipt, 'origin', path)
      if (seen.has(origin)) fail('duplicate-origin', path + '/origin')
      seen.add(origin)
      const row = rows.get(origin)
      if (!row) fail('unknown-origin', path + '/origin')
      for (const name of ['requested', 'served']) {
        if (field(receipt, name, path) !== row.get('version')) {
          fail('version-drift', path + '/' + name, row.get('version'))
        }
      }
      if (!receipt.has('body')) fail('missing-body', path + '/body')
      compare(row.get('body'), receipt.get('body'), path + '/body')
    }
    return { ok: true, verified: rows.size }
  }

  function verify(ledgerJSON, receiptJSON, single) {
    try {
      const a = parse(ledgerJSON)
      const b = parse(receiptJSON)
      return single ? reconcile([a], [b], true) : reconcile(a, b, false)
    } catch (error) {
      if (error.path === undefined) throw error
      return { ok: false, code: error.code, path: error.path, detail: error.detail }
    }
  }
  return Object.freeze({
    canonicalize: text => encode(parse(text)),
    verifyReceipt: (ledger, receipt) => verify(ledger, receipt, true),
    verifyLedger: (ledger, receipts) => verify(ledger, receipts, false)
  })
})()
