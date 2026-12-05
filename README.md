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

## Repo layout (planned)

| Path | What |
| --- | --- |
| `spikes/` | Phase 0 feasibility checks (throwaway) |
| `contracts/` | Escrow contract (Solidity, Hardhat 3) |
| `apps/agent/` | Agent worker: Playwright + LLM + Hedera |
| `apps/web/` | Dashboard + API (Next.js) |
| `apps/demo/` | Demo app with planted bugs |
| `packages/tester-sdk/` | `/tester` route, recorder, bot checks |
| `packages/types/` | Shared TypeScript types |

## Status

- [ ] Phase 0 — feasibility checks (testnet)
- [ ] Phase 1 — core on testnet
- [ ] Phase 2 — harden + mainnet
- [ ] Phase 3 — extensions (regression tests, ENS, re-verify)
- [ ] Phase 4 — submission

## Setup

Secrets live in `~/.qa-init/.env` (never committed). See `.env.example`.
