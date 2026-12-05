# qa-init

> Real testers. AI-verified bugs. Paid only for proof.
>
> 99% of hackathon projects die untested. `npx qa-init` gets yours used and tested, and we only pay for bugs our agent can prove.

Built for **ETHGlobal Agentic Markets (Dec 2026)**, targeting Hedera's **Most Profitable Agent** track.

## What it does

- **Developers** add our package to their web app and fund a USDC budget in an escrow contract on Hedera.
- **Testers and consumers** use the app through a private `/tester` route that records only their sessions.
- **The agent** replays every reported bug in its own browser on the normal URL. It pays from escrow only when it sees the bug itself; anything it cannot verify goes to the developer for review.
- Every verdict, payout and agent fee is logged to the Hedera Consensus Service.

## Repo layout

| Path | What |
| --- | --- |
| `contracts/` | CampaignEscrow (Solidity) + deploy / e2e scripts; deployed IDs in `contracts/deployments/` |
| `apps/api/` | Hono API (campaigns, testers, sessions, reports, ledger, agent P&L) |
| `apps/agent/` | Agent worker: Playwright replay + Claude (Sonnet plans, Haiku judges) + Hedera payouts |
| `apps/web/` | Dashboard (Next.js), built by the teammate |
| `packages/types/` | Shared API contract (TypeScript) |
| `packages/hedera/`, `packages/db/` | Shared Hedera and Postgres helpers |
| `examples/` | Demo apps with planted bugs (shop, Notely) |
| `deploy/` | EC2 setup, systemd, Caddy |
| `spikes/` | Phase 0 feasibility spikes (kept for reference) |
| `docs/` | **Start here:** PRD snapshot, architecture, decisions, deployments, runbook |
| `docs/progress/` | Status, timeline, test results |
| `data/` | Local runtime files (spend ledger, run results, backups); not committed |

## Status

- [x] Phase 0: feasibility checks (testnet)
- [x] Phase 1: core on testnet (11/11)
- [ ] Phase 2: hardening done on testnet (16/16, verifier 33/33, failures 7/7); mainnet pending
- [ ] Phase 3: extensions (x402 re-verify, GitHub issues, regression tests, ENS)
- [ ] Phase 4: submission

Live status: [`docs/progress/STATUS.md`](docs/progress/STATUS.md).

## Setup

Copy `.env.example` to `.env` at the repo root and fill it in (never committed). Then `corepack pnpm install`; see [`docs/runbook.md`](docs/runbook.md).
