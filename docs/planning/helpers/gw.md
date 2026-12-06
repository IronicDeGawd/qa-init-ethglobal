You are helper GW on qa-init. Your worktree is /project/qa-init-wt/gw on branch `feature/x402-treasury`
(branched from `feature/x402-paid-input`). Work only there. Do not ask questions: decide, build, and record decisions
in HANDOFF.md at the worktree root (do NOT commit HANDOFF.md).

Read first: /project/qa-init-ethglobal-agentic-market/context/plan/x402-paid-input.md, then in your worktree
`packages/x402/` (all files: the buyer side already exists and is tested), `apps/agent/src/llm.mjs`,
`apps/agent/src/second-opinion.mjs`, `apps/agent/src/worker.mjs`, `apps/agent/src/verify.mjs`, `apps/api/src/server.mjs`
(style: Hono, plain .mjs, node --test, no TypeScript build), `packages/db/index.mjs`, `packages/hedera/index.mjs`,
`deploy/`, `.env.example`, and the server docs of the installed packages:
`node_modules/.pnpm/@x402+core@*/node_modules/@x402/core` (server, http, facilitator client) and
`node_modules/.pnpm/@x402+hedera@*/node_modules/@x402/hedera` (README "Server" section, `exact/server`).

## Goal: the LLM treasury gateway
Today the agent calls Claude directly with an API key paid by card. Build a small gateway, "the treasury", that owns
the Claude key. The agent pays the treasury on Hedera over x402 for every Claude call, and the treasury only makes
the call when the payment is valid and its limits allow it. Result: the agent's biggest real cost is paid from its
own Hedera account and shows in the books with a transaction id.

## Build (commit after each logical unit, conventional commits, NO AI/Claude attribution or Co-Authored-By lines)
1. `apps/treasury` (package `@qa-init/treasury`, Hono, plain .mjs):
   - `POST /v1/infer` body `{ tier: "fast"|"strong", system, user, maxTokens }` -> `{ text, model, usage }`.
     fast = Haiku (`LLM_MODEL_FAST`, default `claude-haiku-5-5`), strong = Sonnet (`LLM_MODEL_STRONG`, default
     `claude-sonnet-5-5`). Uses `CLAUDE_ANTHROPIC_KEY` via `@anthropic-ai/sdk` (already a dependency of apps/agent).
   - Without payment: HTTP 402 with x402 v2 PaymentRequired (header `PAYMENT-REQUIRED` and JSON body), built with the
     reference packages (`@x402/core` server + `@x402/hedera/exact/server`, facilitator client pointed at
     `X402_FACILITATOR_URL`, default `https://api.testnet.blocky402.com` on testnet and `https://api.blocky402.com`
     on mainnet). Offer HBAR (asset `0.0.0`, amount in tinybars from the tier's USD price and the mirror node
     `/network/exchangerate`) and, when `LLM_TREASURY_USDC_TOKEN` is set, that HTS token (6 decimals).
     `payTo` = `LLM_TREASURY_ACCOUNT_ID`; `extra.feePayer` comes from the facilitator's `/supported` for the network.
   - With payment: verify with the facilitator -> check limits -> call Claude -> settle with the facilitator -> answer
     with `PAYMENT-RESPONSE`. If Claude fails or a limit refuses, do NOT settle (the caller is not charged) and
     answer with a clear JSON error. The gateway holds no Hedera private key.
   - Limits (all from env, all enforced before the Claude call, each with a plain-English error):
     `TREASURY_ALLOWED_PAYERS` (comma list of Hedera account ids; empty = nobody: this is not a public Claude proxy),
     tier prices `TREASURY_PRICE_FAST_USD` (default 0.01) / `TREASURY_PRICE_STRONG_USD` (default 0.05),
     max answer tokens per tier (defaults 1500 / 3000; a larger `maxTokens` is refused), max input characters,
     calls per payer per day (`TREASURY_CALLS_PER_PAYER_PER_DAY`, default 500), total Claude spend per day in USD
     (`TREASURY_DAILY_BUDGET_USD`, default 5, estimated from token usage with the price table in llm.mjs),
     and an off switch `TREASURY_ENABLED` (must be `1` to serve).
   - Record every call in Postgres through `@qa-init/db` (new table `treasury_calls`: at, payer, tier, model, tx_id,
     price_usd, llm_cost_usd, input_tokens, output_tokens; add the SQL as `apps/treasury/sql/001_init.sql` and run it
     at start like apps/api does). `GET /health` and `GET /v1/stats` (today's calls, income, Claude cost, per tier;
     no payer secrets).
   - Listens on 127.0.0.1 only by default (`TREASURY_PORT`, default 18795).
   - Put the pure logic (pricing USD -> tinybars / token units, limit decisions, request validation) in its own
     module with thorough `node --test` unit tests. Test the HTTP flow with a stub facilitator and a stub Claude
     client (dependency injection): 402 shape, paid happy path, refused payer, over daily budget, Claude failure
     leaves the payment unsettled, oversized request.
2. `packages/x402`: allow plain http only for loopback hosts (127.0.0.1, ::1, localhost) in `paidFetch`, everything
   else stays https-only; add tests. Keep every existing test passing.
3. `apps/agent/src/llm.mjs`: when `LLM_TREASURY_URL` is set, `ask()` pays the treasury through `paidFetch` (reuse the
   buyer setup pattern of second-opinion.mjs; caps from `LLM_TREASURY_MAX_USDC` / `LLM_TREASURY_MAX_HBAR`; add the
   treasury account to the trusted rules only through the existing pickRequirement checks) instead of calling
   Anthropic directly, and returns the same shape as today plus `txId` and `paidUsd`; `costUsd` becomes the amount
   paid. When it is not set, behaviour is exactly as today. Keep the local spend cap working in both modes.
   Thread the transaction ids through `verify.mjs` to `worker.mjs` so the `LLM_COST` ledger rows carry a tx id and
   a note saying the call was paid to the treasury over x402 (one row per paid call is fine). Unit-test the pure
   parts.
4. `deploy/qa-treasury.service` and `deploy/qa-treasury-mainnet.service` modelled on the existing unit files, and the
   new env names (commented, no values) in `.env.example`. Do not run or install them.
5. `docs/`: a short `docs/treasury.md`: what it is, the money flow (agent account -> treasury account on Hedera,
   treasury -> Anthropic by card), the limits, how to run it, and a plain statement that these are transfers between
   the team's own accounts and are never counted as revenue.

## Rules
- Never read or print `.env` values; there is no `.env` in your worktree and you must not create one. Never use a
  real key or wallet. All tests use stubs; do not call the live Anthropic API, the live facilitator's /verify or
  /settle, or send any Hedera transaction. Read-only calls to public endpoints (`/supported`, mirror node) are fine.
- Do not push, open PRs, or use gh, aws or ssh. Do not touch `contracts/`, `apps/web`, `context/`, `data/`.
- Check for an existing dependency before adding one; justify any addition in HANDOFF.md.
- Before every commit: the tests of every package you touched pass (`node --test`), and `node --check` passes on
  every changed .mjs file.
- Use the Edit and Write tools for source changes, not sed or scripts.
- HANDOFF.md at the end: what you built, every decision, exact commands to run it and to test it, what is NOT
  verified (everything live), and the env values the owner must provide.
