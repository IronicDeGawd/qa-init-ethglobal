# Architecture (as built)

Where the PRD's original tech-stack plan differs, this file wins. Main differences from the PRD:
the API is a separate Hono service (not Next.js route handlers), Postgres runs next to the agent
(not Neon), contracts are compiled with solc + `@hashgraph/sdk` scripts (not Hardhat), plain pnpm
workspaces (no Turborepo), JavaScript ESM for services with shared TS types.

## Repo layout

| Path | What | Owner |
| --- | --- | --- |
| `contracts/src/CampaignEscrow.sol` | Escrow: campaigns, bonds, payouts, fees, slashing, self-scheduled refund | Irony / Claude |
| `contracts/scripts/` | `deploy.mjs` (any network), `test-e2e.mjs` (testnet escrow test) | Irony / Claude |
| `contracts/deployments/<network>.json` | Deployed IDs + topics + UAID; `CampaignEscrow.abi.json` | generated |
| `packages/hedera/` | Shared Hedera helpers (client, deploy, exec, HCS, mirror) + read-only escrow views (`escrow.mjs`) | Claude |
| `packages/db/` | Postgres helpers + job queue (`FOR UPDATE SKIP LOCKED`) | Claude |
| `packages/types/` | Shared API contract (TS types) for dashboard, package, API, agent | Claude |
| `apps/api/` | Hono API on port 18790; SQL migrations in `apps/api/sql/` | Claude |
| `apps/agent/` | Worker: verify reports, review sessions, apply developer reviews; scripts for e2e/robustness | Claude |
| `apps/web/` | Dashboard (Next.js), not started in this repo yet | Teammate |
| tester package | `/tester` route + rrweb recorder + Turnstile/BotD, not in this repo yet | Teammate |
| `examples/demo-shop/` | Single-page shop with a planted checkout crash | Claude |
| `examples/demo-notes/` | "Notely": login + 3 pages + 3 planted bugs + hidden prompt-injection text | Claude |
| `deploy/` | EC2 setup script, systemd units, Caddy HTTPS | Claude |
| `spikes/` | Phase 0 throwaway spikes (kept for reference) | — |

## Runtime

```
tester browser ──/tester (package: rrweb, Turnstile, BotD)──> API (Hono) ──> Postgres
developer wallet ──createCampaign / stakeBond──> CampaignEscrow (Hedera EVM)
API: POST /api/reports ──enqueue verify_report──> jobs table
agent worker (same box as API):
  claim job → check campaign on-chain → Sonnet plans replay from the rrweb session
  → Playwright replays on the NORMAL url (never /tester), signs in with the campaign test account
  → Haiku judges (text evidence + screenshot) → dedupe (Haiku) → charge report fee
  → pay (escrow.payout) / slash (escrow.slash) / nothing → HCS verdict + ledger messages
```

- The agent's operator account is the escrow's immutable `agent`: the only address that can pay or slash.
- Mirror node is used for all reads (balances, contract views, tx fees); it lags our own txs by a few seconds,
  so payout caps use min(chain remaining, budget − our spent).
- Untrusted text (report, tester actions, page text) is fenced in tags and the models are told never to obey it.

## Money flow (USDC, 6 decimals)

| Event | Developer budget | Tester | Treasury (agent revenue) |
| --- | --- | --- | --- |
| Report verified (any verdict) | −0.05 | | +0.05 |
| REPRODUCED, payout X | −1.1·X | +X | +0.1·X |
| NOT_REPRODUCED | | bond −0.10 | +0.10 |
| DUPLICATE / INCONCLUSIVE | | | |
| Session reward S (genuine session, once per tester per campaign) | −1.1·S | +S | +0.1·S |
| Campaign end | leftover refunded by the contract's own scheduled call (HIP-1215) | | |

Bond: 0.50 USDC, required to start sessions and to report. Defaults: session 0.25, bugs 1 / 2 / 3–5 by severity.

## Verdicts

`REPRODUCED` (paid) · `NOT_REPRODUCED` (bond slashed) · `INCONCLUSIVE` (developer reviews; `POST /api/reports/:id/review`)
· `DUPLICATE` (real but already paid; nothing moves) · sessions: `ACCEPTED` / `REJECTED`.

Severity rubric (ordered, first match wins): high = data loss or checkout/payment/sign-in blocked or security;
medium = core action fails or wrong result, recoverable; low = setting/preference/cosmetic/minor.

## API (port 18790)

Public: `GET /health`, `GET /api/agent`, `GET /api/agent/pnl`, `GET /api/campaigns[/:id][/sessions|/reports]`,
`GET /api/ledger`, `GET /api/testers/:id`, `GET /api/reports/:id/screenshot`.
Tester: `POST /api/testers` (returns `testerKey` once), `POST /api/tester-sessions` (needs `testerKey`; Turnstile + BotD + bond check;
403 for a tester the agent blocked, e.g. bond withdrawn before a NOT_REPRODUCED verdict),
`POST /api/tester-sessions/:id/events|end` and `POST /api/reports` (Bearer session token).
Developer: `POST /api/campaigns` (must be the on-chain funder; returns one-time `devToken`),
`POST /api/reports/:id/review` (header `x-dev-token`).
Types: `packages/types/index.ts`.

## Identity

HCS-14 UAID tied to the agent's account (CAIP-10), profile JSON on its own HCS topic; every verdict carries the UAID.
