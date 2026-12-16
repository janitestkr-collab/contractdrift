import { readFileSync } from 'node:fs'
import { isUtf8 } from 'node:buffer'
import '../docs/verifier.js'

export const { canonicalize, verifyReceipt, verifyLedger } = globalThis.ContractDrift

function read(path) {
  const bytes = readFileSync(path)
  if (!isUtf8(bytes)) throw new Error('Invalid UTF-8')
  return bytes.toString('utf8')
}

if (import.meta.main) {
  if (process.argv.length !== 4) {
    console.error('Usage: npm run verify:ledger -- ledger.json receipts.json')
    process.exitCode = 2
  } else {
    try {
      const result = verifyLedger(read(process.argv[2]), read(process.argv[3]))
      console.log(JSON.stringify(result))
      if (!result.ok) process.exitCode = 1
    } catch {
      console.error('Cannot read both inputs as UTF-8 JSON.')
      process.exitCode = 2
    }
  }
}
