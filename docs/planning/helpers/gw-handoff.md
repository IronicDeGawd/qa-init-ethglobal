# HANDOFF: LLM treasury (helper GW, branch `feature/x402-treasury`)

Not committed on purpose. Branch is based on `feature/x402-paid-input`. Nothing pushed, no PR.

## Commits (all brief steps done)

| Step | Commit | What |
|---|---|---|
| 2 | `24b147f` | `packages/x402`: plain http only for 127.0.0.1 / [::1] / localhost; optional `payTo` pin in `pickRequirement` |
| 1 | `0c4e6d0` | `apps/treasury`: the gateway (Hono), pure rules module, Postgres books, HTTP tests with stubs |
| 3 | `7d255e7` | `apps/agent`: `ask()` pays the treasury when `LLM_TREASURY_URL` is set; tx ids reach the `LLM_COST` rows |
| 4 | `070f179` | `deploy/qa-treasury.service`, `deploy/qa-treasury-mainnet.service`, mainnet agent override, `.env.example` |
| 5 | `57d836b` | `docs/treasury.md` |

This session resumed after a cut-off: steps 1 and 2 were already committed and the tree was clean; steps 3-5 and
this file were done here.

## Decisions

Treasury (step 1, from the earlier session, kept as is):
- `POST /v1/infer` validates the body before quoting, so a bad request gets 400 and never touches the facilitator.
- Order on a paid request: decode -> match against today's terms -> replay check -> facilitator verify -> limits ->
  Claude -> facilitator settle -> answer. A refused limit or a Claude failure returns a JSON error and never settles.
- If settlement fails after Claude answered, the answer is withheld (402 `settle_failed`) and the Claude cost is
  still booked as `unsettled` so the daily budget stays honest.
- A payment fingerprint already taken to Claude cannot buy a second call (15 min memory); after a Claude failure the
  same signed payment may be retried.
- Calls still running count toward the per-payer and daily-budget limits (no overshoot by parallel calls).
- HBAR is offered only when the mirror rate is known; USDC (if configured) is offered first. Days are UTC days.
- Extra limits beyond the brief: `TREASURY_MAX_IMAGES` (2) and `TREASURY_MAX_IMAGE_CHARS` (4,000,000), because the
  agent's judge call attaches a base64 screenshot. Body limit 12 MB.
- The table also has `status`, `asset`, `amount`, `error` columns (needed for unsettled rows and USD reporting).

Agent (step 3):
- Pure logic in `apps/agent/src/llm-pay.mjs` (+ tests): config, payment rules, worst-case cost, refusal messages,
  ledger rows. It imports only `@qa-init/x402/policy.mjs`, so tests load no Hedera SDK.
- `llm.mjs` branches to `askTreasury` only after the existing fault/tier checks; the direct path is byte-for-byte the
  same logic. x402 and Hedera modules are loaded lazily, only in treasury mode.
- Payee pin: `LLM_TREASURY_ACCOUNT_ID` is required when `LLM_TREASURY_URL` is set and is passed as `payTo` to the
  existing `pickRequirement` checks; no other trust was added (fee payers stay the Blocky402 list).
- Caps per call: `LLM_TREASURY_MAX_USDC` default 0.06 (covers strong at 0.05), `LLM_TREASURY_MAX_HBAR` default 1
  (about $0.20 at today's rate; strong is about 0.25 HBAR). USDC is allowed only when the agent holds at least one
  call's cap, else HBAR (same pattern as second-opinion.mjs). The agent's USDC id is `LLM_TREASURY_USDC_TOKEN`, else
  the network's standard USDC.
- Local spend cap (`LLM_BUDGET_USD`, `data/llm-spend.json`) is checked against the largest possible payment before
  paying, and incremented by the amount actually paid. `costUsd` = `paidUsd` = amount paid (HBAR valued at the mirror
  rate at the time of the call).
- Return shape: as before plus `txId`, `paidUsd`, `asset`, `amount`, `payTo`.
- If the treasury refuses before payment, or the payment is not settled, `ask()` throws with the treasury's error
  text; the existing worker policy (report -> INCONCLUSIVE, no fee charged) applies.
- Threading: `verifyReport`, `findDuplicate`, `reviewSession` take an optional `calls` array and push each Claude
  result into it. The worker books `LLM_COST` rows from it: direct mode = one summed row with the old note (same as
  before, including the $0 row on verify_report); treasury mode = one row per paid call with the tx id and the note
  "… call paid to the LLM treasury 0.0.x over x402 (amount of asset)". These rows also go into the HCS ledger message.
- A job that fails part-way still books its already-paid treasury calls (DB only, note ends "(job failed)"), because
  that money really left the account. Direct-mode failures book nothing, as before.
- The Anthropic client is still constructed in treasury mode; it needs no key to construct (checked), so the agent no
  longer needs `CLAUDE_ANTHROPIC_KEY` once `LLM_TREASURY_URL` is set.

Deploy (step 4):
- Testnet treasury on 127.0.0.1:18795, mainnet on 127.0.0.1:18796 with `qa_init_mainnet`.
- Both units read the shared repo-root `.env`; dotenv never overrides a variable systemd already set (checked: an
  empty value stays empty). So the mainnet treasury unit forces `TREASURY_ENABLED=0`, `TREASURY_ALLOWED_PAYERS=` and
  the mainnet USDC id, and the mainnet agent unit forces `LLM_TREASURY_URL=`. Otherwise testnet account numbers from
  `.env` would be trusted on mainnet, where the same numbers belong to strangers.
- `setup-ec2.sh` was NOT changed: the brief says do not install the units. Install by hand (below).

## Dependencies

No new packages. `apps/treasury` uses `hono` and `@hono/node-server` (same versions as `apps/api`),
`@anthropic-ai/sdk` (same as `apps/agent`), `@x402/core` and `@x402/hedera` (same as `packages/x402`), and
`@qa-init/db`. `pnpm-lock.yaml` changed only to link these into the new workspace package.

## Commands

Tests (all stubbed, no network):
```sh
cd /project/qa-init-wt/gw/packages/x402 && node --test                     # 18 pass
cd /project/qa-init-wt/gw/apps/treasury && node --test "src/*.test.mjs"    # 38 pass
cd /project/qa-init-wt/gw/apps/agent    && node --test "src/*.test.mjs"    # 18 pass
```

Wiring smoke (run this session, not committed, at `/tmp/gw-smoke/smoke.mjs`): the agent's real `makeBuyer` with a
freshly generated throwaway key, `payRules`/`treasuryConfig`, and `paidFetch` against the treasury app with a stub
facilitator and stub Claude, in-process. Result: fast and strong calls paid (5027021 / 25135102 tinybars = $0.01 /
$0.05), answers returned, settlements booked with tx ids, and a wrong payee pin refused before signing.
`node /tmp/gw-smoke/smoke.mjs`

Run (on the box, after the env values below are in `.env`):
```sh
node apps/treasury/src/server.mjs          # or: pnpm --filter @qa-init/treasury start
curl -s 127.0.0.1:18795/health
curl -s 127.0.0.1:18795/v1/stats
# install like setup-ec2.sh does for the other units:
sudo sh -c 'sed "s#__REPO__#$PWD#g; s#__USER__#$USER#g" deploy/qa-treasury.service > /etc/systemd/system/qa-treasury.service'
sudo systemctl daemon-reload && sudo systemctl enable --now qa-treasury
# then set LLM_TREASURY_URL for the agent and restart qa-agent
```

## NOT verified (everything live)

- No call to the live Anthropic API, the live facilitator's `/verify` or `/settle`, or any Hedera transaction.
- The treasury server has not been started against a real Postgres (`sql/001_init.sql` not run anywhere);
  `server.mjs` only passed `node --check`.
- Blocky402 accepting the treasury's terms (fee payer, `extra` fields, HTS token transfer) on testnet or mainnet.
- The settlement header's transaction id format from the real facilitator (the agent reads `transaction`, falling
  back to `transactionId`).
- The agent's lazy x402/Hedera load in treasury mode inside the real worker, and mirror-node `tokenBalance` for the
  operator.
- The systemd units (not installed, not run). The mainnet agent override line is untested on the box.
- Known gap: if the treasury settles but then sends no usable body (should not happen: it settles only right
  before answering 200), the payment is counted in `data/llm-spend.json` but not in the worker's ledger rows.
- Failed-job paid-call rows are written to the DB ledger but not to HCS (the job never reaches `publish`).
- Not done: `context/progress.md` / `structure.md` updates (the brief forbids touching `context/`).

## Env values the owner must provide

Treasury (testnet, repo-root `.env`):
- `CLAUDE_ANTHROPIC_KEY` (already there)
- `TREASURY_ENABLED=1`
- `LLM_TREASURY_ACCOUNT_ID` = a Hedera account the team controls, different from `HEDERA_OPERATOR_ID`; associate it
  with USDC if USDC should be accepted
- `TREASURY_ALLOWED_PAYERS` = the agent's `HEDERA_OPERATOR_ID`
- optional: `LLM_TREASURY_USDC_TOKEN=0.0.429274` (testnet USDC), price/limit overrides

Agent (testnet):
- `LLM_TREASURY_URL=http://127.0.0.1:18795/v1/infer`
- same `LLM_TREASURY_ACCOUNT_ID` as the treasury (the payee pin)
- optional: `LLM_TREASURY_MAX_USDC`, `LLM_TREASURY_MAX_HBAR`

Mainnet: edit the commented lines in `deploy/qa-treasury-mainnet.service` (`LLM_TREASURY_ACCOUNT_ID`,
`TREASURY_ALLOWED_PAYERS` = `HEDERA_MAINNET_OPERATOR_ID`, `TREASURY_ENABLED=1`) and in
`deploy/qa-agent-mainnet.service` (`LLM_TREASURY_URL=http://127.0.0.1:18796/v1/infer`, `LLM_TREASURY_ACCOUNT_ID`).

Accounting: the agent -> treasury payments are transfers between the team's own accounts, never revenue.
