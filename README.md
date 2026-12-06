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
| Try it as a tester (testnet, play money) | https://qa-init.lowoniron.dev/test?net=testnet (sessions open the demo shop at `try.35-154-253-246.sslip.io`) |
| APIs | `https://qa-init.lowoniron.dev/testnet` and `/mainnet` |
| Contracts, topics, accounts | [`docs/deployments.md`](docs/deployments.md) |

## Prize rules, checked

Hedera's **Most Profitable Agent** track. Each row links to something you can open and verify.

| Rule | Status | Proof |
| --- | --- | --- |
| The agent has its own Hedera account | Met | Testnet [`0.0.11727648`](https://hashscan.io/testnet/account/0.0.11727648), mainnet [`0.0.10978013`](https://hashscan.io/mainnet/account/0.0.10978013) |
| It earns: at least one payment received for work done | Met | A report fee and a 10% payout fee are taken by the escrow call the agent makes after verifying a bug: [mainnet payout](https://hashscan.io/mainnet/transaction/0.0.10978013@1796473966.901537387). Every fee is a row in the [books](https://qa-init.lowoniron.dev/books) |
| It pays for at least one of its own inputs | Met on testnet | Over x402 from its own account: a second opinion bought from another team's model ([tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796533200.694614596)) and its own Claude calls ([tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796532651.041024806)). Switched on for the mainnet agent; no mainnet purchase has happened yet |
| A revenue and cost ledger, viewable on HashScan | Met | Ledger topic: [testnet](https://hashscan.io/testnet/topic/0.0.11741689), [mainnet](https://hashscan.io/mainnet/topic/0.0.10978022). Verdict topic: [testnet](https://hashscan.io/testnet/topic/0.0.11741688), [mainnet](https://hashscan.io/mainnet/topic/0.0.10978021). Read as a statement on the [books page](https://qa-init.lowoniron.dev/books) |
| Revenue from counterparties other than the builder | Not yet | Every paying campaign so far was funded by the team, on both networks. The site and the tester package are public for an outside developer to fund one |
| Public repo with setup, architecture and the economic model | Met | This README: [Run it](#run-it), [How it works](#how-it-works), [Economic model](#economic-model); [`docs/architecture.md`](docs/architecture.md) |
| Demo video showing the agent earning and spending | With the submission | Linked on the ETHGlobal project page |

Extra-credit items:

| Item | Status | Proof |
| --- | --- | --- |
| Mainnet | Done, by our own choice (the rules do not require it) | Escrow [`0.0.10978020`](https://hashscan.io/mainnet/contract/0.0.10978020); a first campaign ran its whole life there: funded, a real bug paid, a fake report slashed, leftover refunded by the contract's own scheduled call. Details in [`docs/deployments.md`](docs/deployments.md) |
| Ledger on HCS | Done | Topics above |
| On-chain identity (HCS-14) | Done | Agent profile topic: [testnet](https://hashscan.io/testnet/topic/0.0.11742152), [mainnet](https://hashscan.io/mainnet/topic/0.0.10978023) |
| Earning from other teams' agents | No | Not built |

## Also on Bitcoin (Tachi Signet)

On the testnet stack a campaign can settle on a second **rail**: Tachi, an EVM on Bitcoin Signet, with gas paid
in sats and a test token. Same API, same agent, same verifier; the Tachi escrow pays or slashes, and verdicts still
go to the Hedera topics. Funding and staking use a command-line tool (no browser wallet signs on Tachi). Rail,
CLI, contracts, transaction links, what is mocked and the security note: [`docs/tachi.md`](docs/tachi.md).

## How it works

1. **A developer funds a campaign.** They add the `qa-init` package to their web app and put a USDC budget into
   the `CampaignEscrow` contract on Hedera. The contract schedules its own refund of whatever is left when the
   campaign ends.
2. **A tester starts a session on qa-init's tester page.** They need a 0.50 USDC bond staked in the same contract.
   The person check runs on qa-init's own site; the browser is then sent to the app with a one-time pass, and the
   package there starts recording. A developer needs no bot-check setup. Normal visitors are never recorded and
   never see the tester UI.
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
- **Campaign registration is first come, first served too.** The API checks that a campaign was funded on-chain by
  the account named in the request, but not that the caller controls that account. Someone who registers a funded
  campaign before its owner gets its developer key. The fix is a wallet signature at registration.
- **The bot check uses Cloudflare's test keys** on the live demo, so the Turnstile step passes everyone. It now
  runs only on qa-init's own site, so one real key for one hostname closes this for every project. BotD runs in
  the app when the pass is redeemed and does refuse automated browsers, but it is reported by the browser.
- **Agent profit on the books page nets two accounts.** Fees and slashes land in the fee treasury account; costs
  are paid from the agent's own account. Claude calls paid to the LLM treasury are transfers between the team's
  accounts, shown as a cost of the agent.
- **Not yet tried with a real wallet:** funding a campaign from the web app's form and the developer's pay / reject
  buttons. Campaigns so far were funded by scripts.
- **The `npx qa-init` installer is not built** and the package is not on npm. It installs from this repo's GitHub
  release: `npm install https://github.com/IronicDeGawd/qa-init-ethglobal/releases/download/tester-package-v0.1.0/qa-init-0.1.0.tgz`
  (see `packages/tester-sdk/README.md`).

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

- AI coding tools (Claude) were used across this codebase, under the team's direction.
- The spec and plans the work followed are in the repo: [`docs/PRD.md`](docs/PRD.md),
  [`docs/decisions.md`](docs/decisions.md) and [`docs/planning/`](docs/planning/).
- The product itself uses AI: the agent plans each replay with Claude Sonnet, judges it with Claude Haiku, and may
  buy a second opinion from another model.

## More

- [`docs/architecture.md`](docs/architecture.md): how the parts fit together
- [`docs/deployments.md`](docs/deployments.md): every contract, topic, account and address
- [`docs/tachi.md`](docs/tachi.md): Tachi Signet as a settlement rail
- [`docs/progress/log.md`](docs/progress/log.md): what was built and proven, in order
