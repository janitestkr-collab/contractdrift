# ContractDrift

**[Open the trace diff and mutation lab](docs/index.html)** in a browser from this checkout. Select a turn, inspect any captured span or run 896 synthetic mutations against the same verifier used by the CLI. No server or install is required for the page.

**Two contract audits passed. Sentry showed the second reused the wrong response.**

> One endpoint (`GET /v1/builds/42`) serves two client contracts via `X-Client-Contract`: `2026-current` returns `{"duration_ms": 12500}`, while `2024-legacy` also returns `"duration_s": 12.5`. In `v1` (`56ad7a5`), a deliberately specified route-only cache (`'GET ' + path`) reused Turn 1's response across client versions. In `v1-reverse` (`6e5f5e69`), Turn 1 called the server (`10` spans, origin `d8f8bf00`), and Turn 2 returned **`PASS`** with zero exceptions alongside `"Evidence version mismatch."`. Combining Turn 1's `10`-span trace, Turn 2's `5.07 ms` hit (`Trace 93d17a00`, `7` spans, `0` downstream spans) reusing origin `d8f8bf00`, and the server ledger's single traced GET localized the skipped request, while Sentry Conversations tied that reused origin directly back to Turn 1. Scoping the cache key to `['GET', path, version]` in `v2` (`e08d095`) restored **`0 -> 3` downstream spans (`http.client` → `http.server` → `serialize`)** on `Trace 762e7cd6` (`10` spans, fresh origin `445d5a0d`), raised supported verdicts from **4/6 → 6/6**, and dropped completed mismatch events from **2 → 0** while keeping same-version caching intact.

![Matched Reverse Turn 2 Receipt Mismatch — 0 -> 3 Downstream Spans](docs/figures/fig0-hero-receipt-mismatch.png)

---

## Architecture & Distributed Trace Flow

ContractDrift runs two isolated Node.js 24 processes (`agent/run.js` and a forked `server/api.js`) with `@sentry/node 11.27.0` (`defaultIntegrations: false`, `traceLifecycle: 'stream'`). On Turns 1 and 2, the local 1.5B model (`qwen2.5-1.5b-instruct-q4_k_m`) chooses whether to call `inspect_contract` or `probe_endpoint` first; host code constrains subsequent calls to unfinished prerequisites and deterministic `verify()` + answer formatting own the verdict.

```mermaid
flowchart LR
    U["User Prompt (3 Turns)<br/>audit-7f89 · Conversation ID"] --> A["agent/run.js<br/>gen_ai.invoke_agent"]
    A --> M["llama.cpp (127.0.0.1:11435)<br/>qwen2.5-1.5b-instruct-q4_k_m<br/>gen_ai.chat ($0.00 API)"]
    A --> T1["gen_ai.execute_tool<br/>inspect_contract"]
    A --> T2["gen_ai.execute_tool<br/>probe_endpoint + evidenceCache()"]
    A --> T3["gen_ai.execute_tool<br/>verify_schema"]
    T2 -- "Cache Miss: http.client<br/>sentry-trace + baggage + X-Client-Contract" --> S["server/api.js (forked)<br/>http.server → serialize"]
    S -- "X-Served-Contract + X-Origin-ID" --> T2
    S -. "Independent uncached check<br/>(no trace headers, post-audit)" .-> V["Ground-Truth Verifier<br/>valid / correct / supported"]
```

```text
gen_ai.invoke_agent (ContractDrift)
├── gen_ai.chat (qwen2.5-1.5b-instruct-q4_k_m)          [Turn choice: inspect_contract]
├── gen_ai.execute_tool (inspect_contract)
├── gen_ai.chat (qwen2.5-1.5b-instruct-q4_k_m)          [Turn choice: probe_endpoint]
├── gen_ai.execute_tool (probe_endpoint)
│   └── http.client (GET /v1/builds/:id)                [Skipped on v1 stale cache hit!]
│       └── http.server (GET /v1/builds/:id)            [Continued in forked server/api.js]
│           └── serialize (Serialize build)
├── gen_ai.chat (qwen2.5-1.5b-instruct-q4_k_m)          [Turn choice: verify_schema]
└── gen_ai.execute_tool (verify_schema)
```

---

## Judge Verification (Zero Login, Offline After Install, $0.00)

Requires **Node.js >= 24** (`24.18.0` tested). Installing dependencies (`npm ci --ignore-scripts`) may require network access if packages are not cached. Once installed, both verification commands run completely offline over **local HTTP** (`127.0.0.1`) with **telemetry off** (no credentials or network export):

> **Release branch vs. frozen historical tags:** `agent/replay-demo.js`, `LICENSE`, `README.md`, and `docs/` ship on the release checkout (`main`). The two historical commits tagged `v1` (`56ad7a5`) and `v2` (`e08d095`) are preserved untouched so the `v1..v2` cache fix diff stays exact; neither tag ships `agent/replay-demo.js`.

```bash
npm ci --ignore-scripts
npm run replay
npm test
```

What each command verifies (on the `main` release checkout):
1. **`npm run replay` (`agent/replay-demo.js` — deterministic offline check, no LLM):** Forks the real `server/api.js` on `127.0.0.1` (`local HTTP`, `telemetry off`) and runs a deterministic tool queue across all three 3-turn scenarios (`forward`, `reverse`, `same`) for both the `v1` route-only cache baseline and `v2` contract-scoped `audit()`. Retains all **8 probe records + 12 ground-truth records (`20` distinct rows)**, reconciles every row's `origin`, `version`, and `body` **1-to-1** against the server ledger, dynamically derives probe GET breakdowns (`1/1/1` vs `2/2/1`) plus `12` truth GETs and per-scenario unsupported counts (failing closed on any missing, duplicate, or altered row), and prints `Supported: 4/6 -> 6/6 | Runs with mismatches: 2 -> 0` (exit `0`).
2. **`npm test` (`node --test`):** Passes **`10/10` offline tests** on `v2` (`e08d095`, observed `~0.9–3.9 s` Node runner with dependencies present). Includes the cross-version cache regression test (`reuse is scoped to client version and wrong fresh evidence cannot poison a retry`) added in `v2`, which fails with `Missing expected rejection` when applied to `v1` (`56ad7a5`).

---

## Inspect nested receipts offline

The lab adds a standalone verifier on the `main` release checkout. It checks evidence against a trusted ledger. It does not authenticate that ledger or decide which fields a business contract requires.

```sh
npm run verify:adversarial
npm run verify:ledger -- ledger.json receipts.json
```

Supply two nonempty UTF-8 JSON arrays. For example, save this server export as `ledger.json`.

```json
[{"origin":"req-42","version":"build","body":{"metrics":[{"ms":12500,"id":9007199254740993}]}}]
```

The matching `receipts.json` can reorder keys and use equivalent decimal notation.

```json
[{"origin":"req-42","requested":"build","served":"build","body":{"metrics":[{"id":9007199254740993,"ms":1.25e4}]}}]
```

Change the final digit of the ID to `2` to see a rejection at `/receipts/0/body/metrics/0/id`. Exit codes are 0 for a match, 1 for rejection and 2 for usage or file errors. Each HTTP origin must occur exactly once on each side. Both version fields must match the server. Extra envelope metadata is ignored. Every body field counts, including extra fields, array order and types.

Node exports `canonicalize(text)`, `verifyReceipt(rowText, receiptText)` and `verifyLedger(rowsText, receiptsText)` from `agent/verify-ledger.js`. Pass original JSON text to preserve duplicate keys and decimal precision. Object keys sort by UTF-16 code units, duplicate decoded keys fail, and decimals compare exactly with signed zero folded to zero. The canonical encoding is specific to this tool. Limits per input are 1,048,576 UTF-16 units, 256 nesting levels and 128 exponent characters before and after normalization. The existing replay retains its object API and rejects a lossy conversion from the wire.

## Optional: Live `$0` Local Model + Sentry Developer Free Run

1. **Start a local `llama.cpp` server** (`b10737` or newer) with **Qwen2.5-1.5B-Instruct Q4_K_M**:
   ```bash
   llama-server -m qwen2.5-1.5b-instruct-q4_k_m.gguf \
     --alias qwen2.5-1.5b-instruct-q4_k_m \
     --port 11435 --jinja -c 768 -np 1 --no-repack
   ```
2. **Create an external `.env` file strictly outside this repository** (for example `/tmp/contractdrift-sentry.env`, never committed to Git; `.gitignore` also ignores `*.env`, `.env*`, and `.sentry-local.env`) containing only:
   ```text
   SENTRY_DSN=<your-project-dsn>
   ```
   *(Replace `<your-project-dsn>` with your free Sentry Developer project DSN; `telemetry.js` validates DSN syntax before initializing the SDK.)*
3. **Run any scenario (`forward`, `reverse`, `same`)** against a clean checkout (so `release` tags the commit SHA):
   ```bash
   # Deterministic replay mode (no model required; envelopes dropped locally, zero network export)
   AUDIT_ENV_FILE=/tmp/contractdrift-sentry.env node agent/run.js forward replay

   # Calls local model; drops Sentry envelopes locally (zero network export)
   AUDIT_ENV_FILE=/tmp/contractdrift-sentry.env node agent/run.js forward local

   # Exports live traces, Conversations, and mismatch events to your Sentry project
   AUDIT_ENV_FILE=/tmp/contractdrift-sentry.env node agent/run.js forward send
   ```

> **Privacy & Telemetry Filter Details (`telemetry.js`):** Sets `sendDefaultPii: false`. In `beforeSendSpan` (`L18-28`), span attributes are restricted to an explicit allowlist: prefixes `gen_ai.`, `contract.`, `audit.`, `cache.`, `evidence.`, `http.`, exact key `user.id`, and the nine Sentry attribute prefixes `sentry.op`, `sentry.origin`, `sentry.segment`, `sentry.environment`, `sentry.release`, `sentry.sample_rate`, `sentry.transaction`, `sentry.sdk`, `sentry.exclusive_time` (the regex in `telemetry.js` `L21` anchors only the start of the `sentry.` branch). Because `span()` (`L65-68`) sets `error.type` on caught errors, `beforeSendSpan` strips `error.type` if a span errors (no completed tool error is demonstrated here). In the custom transport (`L41-47`), `sdk.packages` is deleted and serialized envelope items (`envelope[1]`) are scanned to block URLs, local drive paths, `@`, cookies, or authorization headers before transport (`mode='local'` drops all envelopes locally without network export). `issue()` emits at most one mismatch event per process (`reported` guard). *(Note: configuration variable names `SENTRY_DSN` and `AUDIT_ENV_FILE` shown in the optional setup steps above are environment identifiers only — no secret or DSN value is stored in this repository.)*

---

## Live Sentry Verification Results (`v1` → `v2`)

All six completed runs used identical prompts, server code, SDK (`@sentry/node 11.27.0`), local model (`qwen2.5-1.5b-instruct-q4_k_m`, `temperature: 0`, `seed: 42`), and independent post-audit checks.

| Run | Commit | Conversation ID | Duration (ms) | Input / Output Tokens | LLM Calls | Redundant Tools | Traced GETs | Valid | Correct | Supported |
| :--- | :---: | :---: | ---: | ---: | ---: | ---: | ---: | :---: | :---: | :---: |
| `v1-forward` | `56ad7a5` | `186b7cd1` | 64,440 | 869 / 100 | 7 | 0 | 1 | true | 1/2 | 1/2 |
| `v1-reverse` | `56ad7a5` | `6e5f5e69` | 49,819 | 898 / 100 | 7 | 0 | 1 | true | 2/2 | 1/2 |
| `v1-same` | `56ad7a5` | `12172cbb` | 53,689 | 911 / 100 | 7 | 0 | 1 | true | 2/2 | 2/2 |
| `v2-forward` | `e08d095` | `6743bb02` | 47,698 | 894 / 100 | 7 | 0 | 2 | true | 2/2 | 2/2 |
| `v2-reverse` | `e08d095` | `a96e4b68` | 57,921 | 890 / 100 | 7 | 0 | 2 | true | 2/2 | 2/2 |
| `v2-same` | `e08d095` | `90fbc0ee` | 45,610 | 920 / 100 | 7 | 0 | 1 | true | 2/2 | 2/2 |

- **Supported verdicts:** `4/6` (`v1`) → **`6/6`** (`v2`).
- **Mismatch events vs. issues:** **Mismatch events (completed): `2 -> 0`** (`v1-forward`, `v1-reverse`; `0` on `v1-same` and all `v2` runs). Including one excluded RAM-interrupted `v1-reverse` attempt (`391574e1`), **3 total `v1` events grouped into 1 issue (`CONTRACTDRIFT-1`)**.
- **Honest token accounting:** With one completed live run per cell, no latency or token-saving claim is made. Observed `v2-forward` input tokens rose by **`+25` across Turns 1–3** (`357/369/143` → `362/379/153`, total `969` → `994`), reflecting Turn 1's `+5` variance (receipt strings/tokenization) plus the larger `2024-legacy` payload (`duration_s: 12.5`) without isolated single-cause attribution.
- **Pilot loop fix & live reconciliation:** In a separate offline prompt-1 pilot (zero telemetry sent), an unconstrained prompt let the 1.5B model call `inspect_contract` 5 times (`4` repeats). **Repeats consumed 518 of 641 pilot tokens (`80.8%` = 458 input + 60 output). None of 42 completed live decisions repeated a tool within a turn** (`5,982` tokens across `6` runs × `7` calls) after constraining available tools to unfinished prerequisites. Adding the `6` chat spans from RAM-interrupted run `391574e1` (`5` measured responses = `655` tokens, 6th interrupted call unknown) reconciles exactly with Sentry AI Agents Overview (`48` spans / `6,637` tokens).

### Annotated Live Sentry Captures & Demo Media

- [Hero — Matched Reverse Turn 2 Receipt Mismatch](docs/figures/fig0-hero-receipt-mismatch.png) (`93d17a00` vs. `762e7cd6`)
- [Figure 1 — Matched Reverse Turn 2 Full Trace Waterfall](docs/figures/fig1-waterfall-before-after.png) (`93d17a00` vs. `762e7cd6`)
- [Figure 2 — Conversations Cross-Turn Receipt Citation](docs/figures/fig2-conversations-smoking-gun.png) (`186b7cd1` vs. `6743bb02`)
- [Figure 3 — Deduplicated `CONTRACTDRIFT-1` Issue, All 7 Live Conversations & Local Model Ledger](docs/figures/fig3-dedup-issue-and-overview.png)
- [Demo Video (`docs/demo-contractdrift.mp4`)](docs/demo-contractdrift.mp4) · [English Subtitles (`docs/demo-contractdrift.en.srt`)](docs/demo-contractdrift.en.srt) · [18s Silent Teaser GIF](docs/figures/teaser-contractdrift.gif)

---

## Reading the JSON Output

- `checks.valid`: Confirms trace linkage (`http.client` → `http.server` → `serialize`), span ordering (every `gen_ai.chat` closes before its sibling tool starts), token usage integrity, independent ground-truth matching, and 5-second flush completion. Note that `checks.valid: true` can coexist with an unsupported verdict (for example `v1-reverse`, where the trace validly captured the stale cache reuse).
- `correct`: Schema verdicts matching two independent uncached requests made after the audit (`5/6` → `6/6`).
- `supported`: Requires `correct` **plus** a verified receipt served for the requested contract version (`4/6` → `6/6`).
- `redundant`: Repeated tool calls within a single turn (`0` across all `42` completed live decisions).
- `ms`: Wall-clock time across all three audit turns (excludes server startup, ground-truth probes, and telemetry flush).

---

## Credits & Attribution

- `@sentry/node` (`11.27.0`, MIT License)
- `Qwen2.5-1.5B-Instruct` (`qwen2.5-1.5b-instruct-q4_k_m`, Apache-2.0 License)
- `llama.cpp` (`b10737`, MIT License)
- Demo narration generated locally with open-source **Kokoro-82M** (`Apache-2.0`, `kokoro-v1.0.int8.onnx`, voice `am_michael`); original procedural background music and transition effects synthesized in Python/NumPy for this project (MIT License)

## License

Released under the [MIT License](LICENSE) (`Copyright (c) 2026 Daerim Lee (needpair)`). Built fresh in December 2026 for the DEV.to × Sentry Agent Tracing Challenge.
