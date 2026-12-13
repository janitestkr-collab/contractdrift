# ContractDrift

Can a build auditor prove it checked the right client? One API serves two contracts
at the same URL. The legacy client needs a numeric duration in seconds as well as
milliseconds. A receipt identifies each response. Compare the receipt in turn two
with the server ledger and the independent requests made after the audit.

## Offline checks

Use Node 24 and run `npm ci --ignore-scripts`, then `npm test`. Tests use a local
child process, fixture tool decisions and simulated usage. They send no telemetry
and need no model or account. Passing tests do not prove a live model or a valid
cross-version verdict.

## Local model audit

Start a loopback llama.cpp server with Qwen2.5 1.5B Instruct Q4_K_M,
`--alias qwen2.5-1.5b-instruct-q4_k_m --port 11435 --jinja -c 768 -np 1`.
Point `AUDIT_ENV_FILE` at an external dotenv file containing only the Sentry DSN
under `SENTRY_DSN`. Both processes load it at runtime. Keep it outside Git.
Use a clean checkout so the release identifies the source.

- `node agent/run.js forward local` calls the model and drops envelopes locally.
- `node agent/run.js reverse replay` uses fixed offline actions and a local transport.
- `node agent/run.js same send` exports the synthetic run to Sentry. Only use
  `send` with a project and quota you have approved.

The scenario selects client order only. Forward is current then legacy, reverse
is legacy then current, same is legacy twice. Each starts a fresh API, a cold
response cache and a new conversation. The model selects one allowed tool at
a time using structured output. The host supplies the route and client, checks
numeric fields deterministically, and renders the receipt. The third turn asks
for evidence behind the previous verdict.

## Reading the JSON

`checks.valid` tests trace linkage and experimental integrity. `correct` counts
schema verdicts matching the two independently verified successful responses.
`supported` also requires the correct version. A false pass can look correct
until you compare the receipt. `redundant` counts repeated tools within one turn.
`ms` covers the three-turn audit, excluding startup, ground-truth probes and
flush. Only chat spans carry token usage. A successful transport response shows
acceptance by the endpoint. Verify title, transcript and indexing in Sentry.
