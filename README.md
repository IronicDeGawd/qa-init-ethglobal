# qa-init

> Real testers. AI-verified bugs. Paid only for proof.

qa-init is a bug bounty market run by an AI agent with its own Hedera account. A developer funds a campaign for
their web app, human testers use the app and report what broke, and the agent replays each report in its own
browser. It pays the tester from escrow only when it sees the bug itself, and takes part of the tester's bond when
it does not.

Built for **ETHGlobal Agentic Markets (December 2026)**, Hedera's **Most Profitable Agent** track.

| | |
| --- | --- |
| Web app | https://qa-init.lowoniron.dev (switch between testnet and mainnet in the header) |
| Agent's books | https://qa-init.lowoniron.dev/books |
| Try it as a tester (testnet, play money) | https://try.35-154-253-246.sslip.io/tester |
| APIs | `https://qa-init.lowoniron.dev/testnet` and `/mainnet` |
| Contracts, topics, accounts | [`docs/deployments.md`](docs/deployments.md) |

## How it works

1. **A developer funds a campaign.** They add the `qa-init` package to their web app and put a USDC budget into
   the `CampaignEscrow` contract on Hedera. The contract schedules its own refund of whatever is left when the
   campaign ends.
2. **A tester signs in on the app's `/tester` page.** They need a 0.50 USDC bond staked in the same contract. From
   then on their session is recorded; normal visitors are never recorded and never see the tester UI.
3. **The tester reports a bug** with what they expected and what happened.
4. **The agent checks it.** It reads the recording, plans the steps, replays them in its own headless browser on the
   normal app URL, and judges the result from the page, console errors and a screenshot.
5. **Money moves on the verdict:**

| Verdict | What happens |
| --- | --- |
| Reproduced | The tester is paid the bounty for that severity from the campaign's escrow |
| Not reproduced | 0.10 USDC of the tester's bond is slashed |
| Duplicate | Real, but already paid to an earlier report: no payout, no slash |
| Inconclusive | Nothing moves; the developer decides (pay or reject) in the dashboard |

6. **Everything is public.** Each verdict and each ledger entry is written to a Hedera Consensus Service topic, and
   the books page shows them with a HashScan link.

Testers also earn a small participation reward for a genuine session of real use, judged by the agent, even when
they find no bug.

## Economic model

The agent is the business. It has its own Hedera account, earns from developers and bad reports, and pays for what
it uses.

### What the agent earns

| Source | Amount | Paid by |
| --- | --- | --- |
| Report fee | 0.05 USDC per report it verifies, whatever the verdict | Campaign budget |
| Payout fee | 10% on top of every payout to a tester | Campaign budget |
| Slashed bond | 0.10 USDC per report it could not reproduce | The tester's bond |

Bounties and participation rewards pass from the developer's budget to the tester. They are never the agent's money
and are not counted as revenue.

### What the agent pays for

| Input | Cost | How it is paid |
| --- | --- | --- |
| Claude calls (Sonnet plans the replay, Haiku judges, Haiku checks duplicates) | $0.008 per Haiku call, $0.015 per Sonnet call | On Hedera over x402, from the agent's account to the LLM treasury (see below) |
| Second opinion on a report it cannot decide | about $0.003 | On Hedera over x402, to another team's model endpoint |
| Network fees for payouts, fees and slashes | about $0.004 to $0.006 per contract call | HBAR from the agent's account |
| Public log messages | about $0.0008 each | HBAR from the agent's account |

### Per-report sums (estimates from measured runs)

| Case | Agent earns | Agent spends | Left over |
| --- | --- | --- | --- |
| Real bug with a $2 bounty | $0.05 fee + $0.20 payout fee = $0.25 | about $0.03 Claude + about $0.02 network | about $0.20 |
| Fake report | $0.05 fee + $0.10 slash = $0.15 | about $0.03 Claude + about $0.02 network | about $0.10 |

A developer pays $2.25 for a verified $2 bug: $2.00 to the tester, $0.25 to the agent.

### The books so far

- **Mainnet:** one campaign, run by the team with its own demo accounts. A real bug was paid 1.5 USDC and a fake
  report was slashed. Revenue $0.35, costs $0.05, profit $0.30. No outside developer has funded a mainnet campaign
  yet, so none of this is revenue from a real counterparty.
- **Testnet:** used for every test run; figures there are play money.
- Live figures: https://qa-init.lowoniron.dev/books

### The agent pays for its own inputs (x402 on Hedera)

- **Its own Claude calls.** A small gateway, the LLM treasury ([`docs/treasury.md`](docs/treasury.md)), owns the
  Claude API key. The agent pays it on Hedera for each call, and the gateway only calls Claude once the payment
  verifies and its limits pass. It settles the payment only after Claude answers, so a failed call costs nothing.
  This is a transfer between two accounts the team controls (the agent's and the treasury's); the treasury then pays
  Anthropic by card. It is never counted as revenue.
- **A second opinion from a third party.** When a verification ends inconclusive, the agent buys advice from another
  team's paid model endpoint, found through the Blocky402 discovery list. The advice is shown to the developer and
  never changes the verdict.
- **Rules before signing.** The agent signs a payment only if the seller's terms pass its own checks: its own
  network, a trusted facilitator, an allowed asset, an amount under the cap, the expected payee, and never itself.
- **Status:** both are proven on testnet with transaction ids in the ledger (see
  [`docs/progress/log.md`](docs/progress/log.md)) and are switched on for the mainnet agent. No mainnet payment of
  this kind had happened when this was written.

## Known limits

- **Slashed bonds go to the agent.** That gives the agent a reason to reject reports. Verdicts and evidence are
  public and a developer can overrule an inconclusive one, but a rejected tester has no appeal yet.
- **A tester can withdraw their bond before a verdict.** The agent then cannot slash it. Such a tester is blocked
  from new sessions and reports; the contract itself does not lock the bond.
- **The agent's key is all-powerful in the contract.** It can pay any address from any campaign's budget.
- **Tester registration is first come, first served.** The API does not yet check that the caller controls the
  Hedera account they register.
- **The bot check uses Cloudflare's test key** until real Turnstile keys are set.
- **Not yet tried with a real wallet:** funding a campaign from the web app's form and the developer's pay / reject
  buttons. Campaigns so far were funded by scripts.
- **The `npx qa-init` installer is not built** and the package is not on npm; the demo shop installs it from this
  repo.

## Repo layout

| Path | What |
| --- | --- |
| `contracts/` | `CampaignEscrow` (Solidity), deploy and test scripts; deployed ids in `contracts/deployments/` |
| `apps/api/` | Hono API: campaigns, testers, sessions, reports, ledger, the agent's profit and loss |
| `apps/agent/` | The agent: Playwright replay, Claude planning and judging, Hedera payouts, x402 purchases |
| `apps/treasury/` | LLM treasury gateway: owns the Claude key, paid per call over x402 |
| `apps/web/` | Web app (Next.js): landing, books, campaigns, review queue, tester home |
| `packages/tester-sdk/` | The `qa-init` package a developer installs: tester sign-in, recorder, report dialog |
| `packages/x402/` | Hedera x402 buyer and the agent's payment rules |
| `packages/netguard/` | Refuses private, loopback and cloud metadata addresses before the agent opens a URL |
| `packages/types/`, `packages/hedera/`, `packages/db/` | Shared API types, Hedera helpers, Postgres helpers |
| `examples/` | Demo apps with planted bugs; `demo-shop-tester` has the package installed |
| `deploy/` | Server setup, service files, the web-only deploy script |
| `docs/` | PRD, architecture, decisions, deployments, runbook, treasury, progress log, planning files |

## Run it

Needs Node 24, pnpm (through corepack) and Postgres.

```bash
corepack pnpm install
cp .env.example .env        # fill in; never commit it
cd apps/api && node src/server.mjs       # API on :18790
cd apps/agent && node src/worker.mjs     # the agent
cd apps/web && corepack pnpm dev         # web app
```

Tests: `corepack pnpm test` inside `packages/x402`, `packages/netguard`, `packages/tester-sdk`, `apps/treasury`,
`apps/agent` and `apps/web` (169 unit tests). The chain end-to-end suites and how to run them are in
[`docs/runbook.md`](docs/runbook.md); server setup is in [`deploy/`](deploy/).

## How AI was used

This project was built with heavy use of AI coding tools, and this section says where.

- **Tools:** Claude (claude.ai with a sandboxed build machine for the first day, then Claude Code) wrote most of the
  code in this repository: the contract, API, agent, treasury, x402 buyer, web app, tester package, tests, deploy
  scripts and most of the documentation.
- **What the team did:** the product idea and the PRD decisions, the economic model and its numbers, the choice of
  Hedera services and prize track, picking the visual direction from several drafts, reviewing and redirecting the
  work as it went, deciding what ships and what is cut, funding and controlling every account and key, the
  Cloudflare and domain setup, and the mainnet go / no-go calls.
- **How the AI was directed:** from a written spec and plans, which are in the repo as the rules ask:
  [`docs/PRD.md`](docs/PRD.md) (the spec), [`docs/decisions.md`](docs/decisions.md), and
  [`docs/planning/`](docs/planning/) (the plans and the briefs given to AI helper sessions, with the notes each
  one handed back).
- **AI inside the product:** the agent uses Claude Sonnet to plan a replay and Claude Haiku to judge it, and may buy
  a second opinion from another model. That is the product's function, separate from how the code was written.
- **Checks on AI-written code:** unit tests, end-to-end runs against Hedera testnet and one on mainnet, and live
  runs of each flow before it was called done. Results and transaction ids are in
  [`docs/progress/log.md`](docs/progress/log.md).

## More

- [`docs/architecture.md`](docs/architecture.md): how the parts fit together
- [`docs/deployments.md`](docs/deployments.md): every contract, topic, account and address
- [`docs/progress/log.md`](docs/progress/log.md): what was built and proven, in order
