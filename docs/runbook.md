# Runbook

All commands from the repo root unless noted. Secrets: `.env` at the repo root (template: `.env.example`).
Network is chosen by `HEDERA_NETWORK` (default `testnet`).

## Setup
```bash
corepack pnpm install
# Postgres (local): role qa / db qa_init; DATABASE_URL in .env
```

## Run the services
```bash
cd apps/api && node src/server.mjs          # API on :18790, applies apps/api/sql/*.sql on start
cd apps/agent && node src/worker.mjs         # agent worker (claims jobs from Postgres)
```
Filter logs so keys never print: `... 2>&1 | grep -v -iE "privatekey|_key"`.

## Tests (testnet)
| Suite | Command | Needs | Last result |
| --- | --- | --- | --- |
| Escrow contract | `cd contracts && node scripts/test-e2e.mjs` | — | 11/11 |
| Phase 1 flow | `cd apps/agent && node scripts/phase1-e2e.mjs` | API + agent running | 11/11 |
| Phase 2 flow | `cd apps/agent && node scripts/phase2-e2e.mjs` | API + agent running | 16/16 |
| Failure paths | `cd apps/agent && node scripts/failures-e2e.mjs` | API running, **agent stopped** | 7/7 |
| Verifier matrix | `cd apps/agent && node scripts/robustness.mjs [rounds] [filter]` | nothing (no chain) | 33/33 |

- Matrix costs ~$0.02 per verification (full 3-round run ≈ $0.70). Use the filter for spot checks, e.g. `robustness.mjs 1 notes-delete`.
- Ports used by tests: 4173 (demo shop), 4174 (Notely). Don't run two suites that use the same port at once.
- `FAULT_INJECT=llm|fee|payout|slash` makes that step fail (test hook).
- The agent and the API refuse app URLs that are not on the public internet (loopback, private ranges, cloud metadata).
  The e2e suites use demo apps on 127.0.0.1, so start the API and the agent with `ALLOW_PRIVATE_APP_URLS=1` for local
  test runs. Never set it on a public deployment.
- Results JSON: `data/robustness-<ts>.json`.

## Deploy (any network)
```bash
HEDERA_NETWORK=mainnet node contracts/scripts/deploy.mjs          # Circle USDC + operator as treasury by default
HEDERA_NETWORK=mainnet node apps/agent/scripts/register-identity.mjs
```
EC2: `sudo DOMAIN=api.example.com bash deploy/setup-ec2.sh`, write `.env` in the repo root, `sudo systemctl start qa-api qa-agent`.

## Gotchas
- Mirror node lags our own txs by a few seconds; tests sleep 4–6 s before reading balances.
- Port 8787 and 8790 are taken on the buildbox; the API uses 18790.
- Import Hedera SDK classes from `@qa-init/hedera`, not `@hashgraph/sdk` (two SDK copies in node_modules).
- `createCampaign` needs ~4 HBAR in the developer account; test accounts are created with 30 HBAR.
- Stale `queued` jobs from crashed test runs get picked up by the worker: clear them with
  `UPDATE jobs SET status='failed', error='stale' WHERE status IN ('queued','running')`.
