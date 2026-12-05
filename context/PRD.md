<!-- Snapshot of the live PRD (Claude Doc, rev 30, exported 2026-12-05 ~16:00 IST). The live doc is the source of truth:
     https://claude.ai/artifact/RzcvM8DLDaMJnGnEjeJyWu
     Where this file and context/architecture.md disagree, architecture.md describes what is actually built. -->

# qa-init — PRD (ETHGlobal Agentic Markets)

Dec 5, 2026 · @irony

## Overview

We build an agent that gets hackathon apps used and tested by real people, and pays them only for proof it verifies itself. Target: Hedera **Most Profitable Agent** ($7k), live on mainnet. Submission deadline: Sun Dec 6, 10:30 PM IST; we submit by 8 PM.

**Problem.** Almost every hackathon project ships untested and dies after judging. Solo and small teams cannot find testers, and paid testing platforms trust screenshots and videos that AI can now fake.

**Name and pitch.** qa-init — "Real testers. AI-verified bugs. Paid only for proof." Developers run `npx qa-init` to add the tester route; 99% of hackathon projects die untested, and qa-init gets them used and tested.

**How it works in one line.** Developers add our package and fund a budget on Hedera; testers and consumers use the app through a private `/tester` route that records only their sessions; the agent reproduces every reported bug in its own browser and pays from escrow only when it sees it.

**Goals for this build**

- Working flow on web apps, deployed on Hedera mainnet.
- Real revenue from other hackathon teams (developers funding campaigns), visible on HashScan.
- Every verdict, payout and agent fee logged on Hedera Consensus Service.

**Out of scope now:** Android and iOS testing, proof of personhood, consumer payouts at scale.

## User personas

Four people use or judge the product; the developer is the paying customer.

| Persona | Who | Wants | Pays / earns |
| --- | --- | --- | --- |
| Developer (producer) | Solo or small hackathon team that shipped a web app in 48 hours | Real usage and real bug reports before judging and after | Funds a campaign budget (e.g. $10–50 USDC) + agent fee |
| Tester | Developer or QA-minded person with a browser and spare time | Paid micro-tasks in USDC, no fake-proof disputes | Earns per bug the agent reproduces; stakes a small bond |
| Consumer | Crypto-curious user who tries new apps | Small payouts for genuinely using apps | Earns per verified usage session |
| Judge (Jake Hall, Hedera) | Hedera DevRel judging Most Profitable Agent | Real external revenue, sensible business, mainnet, AI-only novelty | — |

First customers are other teams in this hackathon: every finalist needs a working live deployment, and almost none get tested.

## User flows

Each persona has one short path; the agent does the checking in the middle.

**Developer**

1. Connects a Hedera wallet on our dashboard.
2. Installs the package (`npx qa-init`) and adds one line; the package adds the `/tester` route.
3. Creates a campaign: app URL, optional test account for logged-in pages, payouts (per session, per bug by severity), duration.
4. Funds the budget in USDC into the escrow contract (approve + fund).
5. Watches sessions and verified bugs arrive, each with evidence (screenshot, Playwright replay, console errors).
6. Approves or rejects reports the agent marked inconclusive.
7. At campaign end, leftover budget returns automatically (Hedera scheduled call).

**Tester / consumer**

1. Connects a Hedera wallet + GitHub on our dashboard and gets a unique tester ID.
2. Stakes a small bond (testers only).
3. Picks a campaign and opens `app.com/tester`, signs in with the tester ID (bot checks run here).
4. Uses the app normally; only this session is recorded.
5. Tester: submits a bug linked to the recorded session (what happened vs what was expected).
6. Gets paid in USDC when the agent verifies the session or reproduces the bug; sees the verdict and HashScan link.

**Agent (every report and session)**

1. Consumer session ends → reviews it for real behaviour → pays or rejects.
2. Bug report arrives → replays the session steps on the normal URL in its own browser → reproduced, not reproduced, or inconclusive.
3. Reproduced → dedupes, rates severity, pays the tester, takes its fee. Not reproduced → slashes the bond. Inconclusive → sends to the developer.
4. Logs every verdict, payout and fee to Hedera.

## UI

Two surfaces: our dashboard (Next.js on Vercel) and the small UI the package injects into the developer's app. Look: clean dev-tool style, dark mode first, monospace accents for IDs and hashes, every on-chain item links to HashScan.

| Screen | Who | Key components |
| --- | --- | --- |
| Landing | Everyone | Pitch, live stats (campaigns, bugs verified, USDC paid, agent profit), "Start a campaign" and "Become a tester" buttons |
| Create campaign | Developer | Form: app URL, package install check (pings `/tester`), test account, payouts, duration; approve + fund buttons |
| Campaign view | Developer | Sessions list, bug reports with verdict badges (Reproduced / Not reproduced / Inconclusive), evidence drawer (screenshot, replay, console), review queue, budget spent vs left |
| Tester profile | Tester / consumer | Wallet + GitHub connect, tester ID (copy), bond status, earnings |
| Campaign list | Tester / consumer | Cards: app, platform, payout per session and per bug, slots left |
| Campaign detail | Tester / consumer | "Start session" link to `app.com/tester`, my sessions, submit bug (pick moment from session timeline, describe expected vs actual) |
| Public ledger | Judges, everyone | Every verdict, payout and fee with HashScan links; agent revenue vs cost chart |
| `/tester` sign-in (package) | Tester / consumer | Tester ID input, Cloudflare Turnstile, consent note ("only this session is recorded") |
| Session pill (package) | Tester / consumer | Floating pill: "Recording tester session", "Report bug", "End session" |

## System architecture

Five parts: the dashboard and API on Vercel, the developer's app with our package, Postgres, the agent worker on EC2, and Hedera.

&#91;embedded content: system architecture · 6 parts\]

Testers only ever touch the developer's app and our dashboard; the agent reads jobs from Postgres, replays bugs on the normal URL, and is the only account allowed to release escrow money.

## Agent architecture

One Node worker on EC2 runs four jobs from a Postgres queue; it is the only account allowed to pay out of escrow.

| Job | Trigger | What it does | Model |
| --- | --- | --- | --- |
| Session review | Consumer session ends | Scores real behaviour (duration, pages, action timing, bot-check results) against the campaign's usage rule; pays or rejects | Cheap model + rules |
| Bug verification | Tester submits a report | Turns the recorded session into Playwright steps, replays on the normal URL, judges if the bug appears (console error, failed request, or screenshot check) | Strong model for steps, cheap for checks |
| Dedupe + severity | Bug reproduced | Compares error signature and description with earlier bugs; rates severity to pick the payout tier | Cheap model |
| Ledger | Every verdict, payout, cost | Writes to HCS `verdicts` and `ledger` topics; tracks profit (fees minus inference and compute) | None |

&#91;embedded content: bug verification · 3 outcomes\]

Evidence for every verdict (screenshots, console log, Playwright trace) is stored and its hash goes on HCS, so anyone can check why a tester was or was not paid.

## Hedera and smart contracts

One escrow contract holds all money; the agent can only move it to testers, never to itself beyond its fee.

**CampaignEscrow (Solidity, Hedera EVM, USDC via HTS ERC-20 facade)**

| Function | Who calls | What it does |
| --- | --- | --- |
| `createCampaign(budget, payouts, endTime)` | Developer | Pulls approved USDC, stores payout rules, schedules `refund` at `endTime` via Hedera Schedule Service (HIP-1215, `0x16b`) |
| `stakeBond(amount)` | Tester | Locks a small USDC bond |
| `payout(campaignId, to, amount, verdictHash)` | Agent only | Pays tester/consumer from the campaign budget; sends `feeBps` of it to the agent treasury |
| `slash(tester, amount, verdictHash)` | Agent only | Moves part of a bond to the campaign (fake or unreproducible report) |
| `refund(campaignId)` | Network (scheduled) or developer after end | Returns leftover budget |

**Other Hedera pieces**

- **HCS topics:** `verdicts` (report id, verdict, evidence hash, Playwright replay hash) and `ledger` (fee earned, inference and compute cost) — this is the agent's public profit-and-loss.
- **Agent identity:** HCS-14 (ERC-8004 is not on Hedera mainnet).
- **USDC:** mainnet token `0.0.456858`. Testers' accounts must have USDC associated (HashPack auto-association covers most).
- **Gotchas from the docs:** scheduled calls do not revert (check response code 22); the contract pays its own scheduled gas, so it needs an HBAR balance; `0x16b` only exists on testnet/mainnet, not locally.
- **Open item:** the prize requires the agent to pay for at least one input on Hedera. Plan: buy a second-opinion check or inference over x402 on Hedera (Blocky402) for disputed verdicts.

## Tech stack

TypeScript everywhere, one monorepo, Scaffold HBAR as the starting point so wallet connect, Hedera Skills and the Docs MCP come set up.

| Part | Choice | Why |
| --- | --- | --- |
| Repo | pnpm + Turborepo monorepo: `apps/web`, `apps/agent`, `apps/demo`, `packages/tester-sdk`, `contracts` | One place, shared types |
| Dashboard | Next.js (App Router), Tailwind, shadcn/ui, Hedera WalletConnect from Scaffold HBAR | Fast to build, deploys on Vercel |
| API | Next.js route handlers in `apps/web` (campaigns, testers, session ingest, reports) | No extra service to host |
| Database | Postgres (Neon free tier) + Drizzle ORM; job queue with pg-boss | No Redis needed |
| Session storage | Event batches in Postgres JSONB; S3 bucket if they get large | Keeps it simple |
| Tester package | TS library: React `<TesterRoute/>` + Next.js helper, rrweb recorder, Cloudflare Turnstile, BotD, signed-token upload | Records only tester sessions |
| Agent | Node + TS worker, Playwright (Chromium), Claude API via the Anthropic SDK (Sonnet + Haiku only, $50 hard cap in code) | Needs a long-running box (not Vercel) |
| Models | Cheap model for session review and dedupe; strong model (Claude Sonnet class) for turning sessions into Playwright steps and severity | Cost control = profit |
| Contracts | Solidity, Hardhat 3, `@hiero-ledger/hiero-contracts@0.2.0`, OpenZeppelin | Matches Hedera's own tutorials |
| Hedera client | `@hashgraph/sdk` (HCS, transfers, accounts) + viem via JSON-RPC relay (contract calls) | Native services + EVM |
| Build helpers | Hedera Skills (incl. submission validator), Hedera Docs MCP, Claude Code | Recommended by the judge |

## Deployment and infra

Three hosted pieces plus Hedera; everything starts on testnet and flips to mainnet with one environment variable (`HEDERA_NETWORK`).

| Piece | Runs on | Notes |
| --- | --- | --- |
| Dashboard + API (`apps/web`) | Vercel | Public URL for judges (finalists need a live deployment) |
| Agent worker (`apps/agent`) | AWS EC2, Ubuntu 24.04, `t3.large` (2 vCPU, 8 GB), Docker with the official Playwright image | Long-running; holds the agent key; pulls jobs from Postgres |
| Database | Neon Postgres (or Postgres on the same EC2) | Shared by web and agent |
| Demo app with planted bugs (`apps/demo`) | Vercel | Has the package installed; used in the video |
| Tester package | npm (public) | Other teams install it |
| Contracts + HCS topics | Hedera testnet, then mainnet | Contract funded with HBAR for scheduled calls |

**Mainnet switch (Sat night):** deploy contract to mainnet, create mainnet HCS topics, register HCS-14 identity, set env vars on Vercel and EC2, run one real campaign end to end, then post in the ETHGlobal Discord.

**Keys:** agent operator key only on EC2 (env file, not in the repo). Fees go to a separate treasury account.

## Team split

Irony owns everything on-chain and the agent; the teammate owns everything people see and install. Claude builds alongside both on the VM.

| Owner | Builds |
| --- | --- |
| Irony (web3 + infra) | Escrow contract + tests, HCS topics, HCS-14 identity, agent worker (verification + payouts), EC2 deploy, mainnet switch, submission |
| Teammate (web2) | Dashboard UI (all screens above), tester package (`/tester` route, recorder, Turnstile, BotD, session pill), demo app with planted bugs, landing page |
| Claude | Scaffolding, contract and agent code, API routes, Hedera integration, reviews, README, running the Hedera submission validator |
| Both | Onboarding other teams on Discord, demo video (2–4 min, 720p+, voice, not sped up) |

**Handoff contract between them:** the API shapes (campaign, tester, session event batch, bug report, verdict). Claude writes these as shared TypeScript types first so both sides can start in parallel.

## Teammate brief: UI/UX and the npm package

The teammate owns everything people see and install, and can start now: build against the API contract below with mock data; Irony and Claude make the real API match it in Phase 1.

**Not blocked by anything.** Only three things get wired in later: the real API (Phase 1), wallet and contract calls (Irony), and the real Turnstile key (use Cloudflare's always-pass test site key `1x00000000000000000000AA` until then).

**Where the code goes:** the monorepo layout in Tech stack — `apps/web` (dashboard) and `packages/tester-sdk` (package). Irony creates the public GitHub repo `qa-init` and adds the teammate; Claude pushes the skeleton there.

### Task 1 — Dashboard UI (`apps/web`, Next.js + Tailwind + shadcn/ui)

- [ ] Landing page: pitch ("Real testers. AI-verified bugs. Paid only for proof."), live stats cards, "Start a campaign" and "Become a tester" buttons.
- [ ] Create campaign form: app URL, install check (pings `<app>/tester`), optional test account, payout per session and per bug (low / medium / high), duration; "Approve" and "Fund" buttons (stubs).
- [ ] Campaign view: sessions list, bug reports with verdict badges (Reproduced / Not reproduced / Inconclusive / Pending), evidence drawer (screenshot, replay steps, console errors, HashScan link), review queue with Approve / Reject, budget spent vs left.
- [ ] Tester profile: connect wallet (stub) + GitHub, tester ID with copy button, bond status, earnings.
- [ ] Campaign list and detail for testers: cards, "Start session" link to `<app>/tester`, my sessions, "Report bug" form.
- [ ] Public ledger: every verdict, payout and fee with HashScan links; revenue vs cost chart.

* Look: dev-tool style, dark mode first, monospace for IDs and hashes, every on-chain item links to HashScan.

### Task 2 — npm package (`packages/tester-sdk`, published as `qa-init`)

- [ ] CLI `npx qa-init`: detects a Next.js App Router app, adds `app/tester/page.tsx` and the recorder to the root layout, asks for the campaign ID.
- [ ] `/tester` page: tester ID input, Turnstile widget, BotD check, consent note ("only this session is recorded"); on submit calls `POST /api/tester-sessions` and stores the session token.
- [ ] Recorder (mounted in the root layout, does nothing unless a tester session is active): starts rrweb **after page load** (an init-script version hung page load in Phase 0), also captures console errors and failed requests, sends batches every 5 s.
- [ ] Floating pill while recording: "Recording tester session", "Report bug" (modal: title, what you expected, what happened), "End session".
- [ ] Works across page navigations in the app; never records normal users.

### API contract (mock this)

| Method + path | Body | Returns |
| --- | --- | --- |
| `POST /api/tester-sessions` | `{campaignId, testerId, turnstileToken, botd}` | `{sessionId, token, expiresAt}` |
| `POST /api/tester-sessions/:id/events` (Bearer token) | `{seq, events: rrwebEvent[], consoleErrors: string[], failedRequests: {url, status}[]}` | `204` |
| `POST /api/tester-sessions/:id/end` (Bearer token) | — | `204` |
| `POST /api/reports` (Bearer token) | `{sessionId, title, expected, actual, atTimestamp}` | `{reportId}` |
| `GET /api/campaigns`, `GET /api/campaigns/:id` | — | `Campaign[]`, `Campaign` |
| `POST /api/campaigns` | `{appUrl, testAccount?, payouts, endsAt}` | `Campaign` |
| `GET /api/campaigns/:id/sessions`, `/reports` | — | `Session[]`, `BugReport[]` |
| `GET /api/testers/me`, `GET /api/ledger` | — | `Tester`, `LedgerEntry[]` |

```ts
type Verdict = 'PENDING' | 'REPRODUCED' | 'NOT_REPRODUCED' | 'INCONCLUSIVE';
type Campaign = { id: string; appUrl: string; status: 'DRAFT' | 'FUNDED' | 'ENDED';
  budgetUsdc: number; spentUsdc: number; payouts: { session: number; bug: { low: number; medium: number; high: number } };
  endsAt: string; escrowContractId?: string };
type Tester = { id: string; hederaAccountId: string; github: string; bondUsdc: number; earnedUsdc: number; ensName?: string };
type Session = { id: string; campaignId: string; testerId: string; startedAt: string; endedAt?: string;
  eventCount: number; verdict?: Verdict };
type BugReport = { id: string; sessionId: string; title: string; expected: string; actual: string;
  verdict: Verdict; severity?: 'low' | 'medium' | 'high'; reason?: string; evidence?: { screenshotUrl: string;
  steps: string[]; consoleErrors: string[] }; payoutTx?: string; hcsSeq?: number };
type LedgerEntry = { at: string; kind: 'FEE' | 'PAYOUT' | 'SLASH' | 'REFUND' | 'LLM_COST' | 'COMPUTE_COST';
  amountUsd: number; txId?: string; hcsSeq?: number; note?: string };
```

**Done means:** every screen renders with mock data, the package records a session on a sample Next.js app and posts batches to a mock endpoint, and the demo app (`apps/demo`) has the package installed.

## What Irony needs to prepare

These are the accounts, keys and machines the build needs; keys go into env files, never into chat or the repo.

- [ ] **Hedera testnet:** operator account from portal.hedera.com, key in \~/.qa-init/.env (done); scripts create test developer and tester accounts themselves.
- [ ] **Hedera mainnet:** HashPack wallet with an agent operator account and a separate treasury account; about 100–150 HBAR (token creation and contract deploys cost \~22+ HBAR each at today's price) for contract deploy, HCS messages and scheduled-call gas; $20–50 USDC for our own first campaign.
- [ ] **Claude API:** key in `~/.qa-init/.env` (done). Sonnet + Haiku only; also set a $50 spend limit in the Anthropic Console (the code cap is a backup). OpenRouter and Bedrock not needed.
- [ ] **AWS:** EC2 `t3.large`, Ubuntu 24.04, 30 GB disk, Docker installed, security group open on 22 and 443; optional S3 bucket for session events.
- [ ] **Domain or HTTPS:** a subdomain for the agent box, or Caddy with the EC2 public DNS.
- [ ] **Postgres:** Neon project (free) and its connection string.
- [ ] **Vercel:** team or personal account linked to the GitHub repo.
- [ ] **GitHub:** public repo (required for submission); add the teammate.
- [ ] **Cloudflare:** Turnstile site key + secret (free).
- [ ] **WalletConnect / Reown:** project ID for wallet connect.
- [ ] **npm:** account or org scope to publish the tester package.
- [ ] **Claude Code:** Hedera Skills and Hedera Docs MCP installed.
- [ ] **Name:** qa-init (decided). Register the npm name qa-init and create the public GitHub repo qa-init.

## Phases and timeline

We build in gated phases: a phase starts only when the previous phase's exit check passes. ENS and other extensions wait until the Hedera core works on mainnet.

### Phase 0 — Feasibility checks (done Sat 12:55, testnet)

Small spikes on everything the project depends on, before building the real thing.

- [x] Escrow spike: a tiny contract on testnet receives a test token and pays it out (including token association).
- [x] Scheduled call (HIP-1215): the contract schedules a call to itself and it fires (response code 22).
- [x] HCS: create a topic, submit a message, read it back from the mirror node.
- [x] Recording: rrweb captures a session on a sample page and uploads the events.
- [x] Replay: Claude Sonnet turns recorded events into Playwright steps (no element ids) that reproduce a planted bug.
- [x] Claude: Haiku judges the verdict; about $0.02 and 5–8 s per verification.

**Fallbacks:** scheduled call fails → developer-triggered refund; replay unreliable → reproduce from written steps + developer review. **Teammate in parallel:** dashboard shell and package skeleton from the shared types.

**Phase 0 result (Dec 5, 12:55 IST): all checks passed on testnet.** Escrow associated the token, took funds and paid the tester; the contract scheduled its own refund and the network ran it; HCS round trip worked; rrweb recording replayed exactly; Claude (Sonnet plans, Haiku judges) gave REPRODUCED for a real bug, NOT\_REPRODUCED for a fake report, INCONCLUSIVE for a broken replay. Cost about $0.02 and 5–8 s per verification. Models switched from Bedrock to the Claude API (Sonnet + Haiku only, $50 hard cap in code).

### Phase 1 — Core on testnet (done Sat 13:30)

**Result: exit check passed, 11/11 on testnet.** Real bug REPRODUCED (high) → tester paid 3 USDC from escrow; fake report NOT\_REPRODUCED → bond slashed 0.10; both verdicts on HCS topic `0.0.11741688` (#1, #2). LLM cost ≈ $0.01 per report.

- Escrow `0.0.11741687`, ledger topic `0.0.11741689`, test USDC `0.0.11741683`.
- **Decision:** the API is a separate Hono service (`apps/api`, port 18790 on the buildbox), running on EC2 next to the agent worker (`apps/agent`). The teammate's Next.js `apps/web` calls it over HTTP, so there is no overlap.
- Not in Phase 1 (moved to Phase 2): $0.25 session payouts, duplicate-report check, on-chain check of campaign funding at `POST /api/campaigns`.

Full escrow contract + tests, session ingest API, package with `/tester` route and recorder, agent bug verification → payout → HCS log, basic dashboard screens.

**Exit check:** one campaign end to end on testnet — fund, tester session, bug report, agent reproduces, tester paid, verdict on HCS.

### Phase 2 — Harden and go to mainnet (Sat 21:00–01:00)

Turnstile + BotD, bonds and slashing, consumer session review, scheduled auto-refund, HCS-14 identity; deploy Vercel + EC2; switch to mainnet; first real campaign; post in Discord.

**Exit check:** a real mainnet campaign paid out and visible on HashScan.

**Status (Sat 15:00): testnet part done, 16/16 checks pass. Mainnet is waiting on the funded mainnet account and the EC2 instance.**

- Real bug: REPRODUCED and paid. Fake report: slashed. Same bug reported again: DUPLICATE and not paid. Genuine 70-second session: participation reward. INCONCLUSIVE report: the developer reviews it and that pays the tester.
- Guards: the API refuses a campaign registered by an account that didn't fund it (403). A tester without a bond can't start a session (402). At most 5 reports per session.
- Identity: HCS-14 UAID with a profile topic (testnet `0.0.11742152`). Every verdict carries the UAID.
- Economics, measured on testnet: about $0.015 of Claude plus $0.015 of gas per report, against $0.05 to $0.35 of revenue. Profitable on every verdict. Live at `GET /api/agent/pnl`.
- Deploy kit: `deploy/setup-ec2.sh` sets up Node, Postgres, Chromium, systemd and Caddy for HTTPS.

**Robustness pass (Sat 17:30), all on testnet:**

- **Verifier matrix: 33/33 correct verdicts** across 11 cases × 3 runs, on two apps. The new one, Notely (`examples/demo-notes`), has a login, 3 pages and 3 planted bugs: a crash, wrong data deleted, and a setting that silently doesn't apply. The cases covered real bugs, fake reports, a vague report, an injection written in the report text, and hidden injection text on the page. Dedupe 2/2 (different bugs kept apart, reworded same bug caught). Same severity on every run.
- **Failure paths: 7/7.**
  - Model down → no fee charged.
  - Report fee fails, or payout fails → the verdict is still on HCS and the money error is flagged.
  - Low budget → payout capped to what's left.
  - Budget used up → the report is skipped with no fee, and new sessions are refused.
- **Fixes from the pass:**
  - The agent now verifies before charging the fee.
  - The judge sees the agent's final screenshot.
  - Replay signs in with the developer's test account.
  - Text from the tester and the app is fenced off as untrusted.
  - Severity follows a fixed rubric.
  - Payout caps use the lower of the chain's figure and our own books, because the mirror node lags.
- **Cost:** about $0.02 of Claude per report (the screenshot adds about $0.002). A developer pays about 4 HBAR (about $0.18) in gas to fund a campaign.
- **Policy question:** a vague report ("something is off") gets NOT\_REPRODUCED, so the tester is slashed. Keep it that way, or send vague reports to INCONCLUSIVE with no slash?

**API changes for the teammate** (types are in `packages/types`):

- `POST /api/campaigns` now needs `developerAccountId` and `chainCampaignId`. The developer funds `CampaignEscrow.createCampaign` from their wallet first; budget and end time are read from the chain. The response includes `devToken`, shown once: send it as `x-dev-token` on developer calls.
- New: `POST /api/reports/:id/review` (developer, for INCONCLUSIVE reports), `GET /api/reports/:id/screenshot`, `GET /api/agent` (network, contract, topics, UAID, fees), `GET /api/agent/pnl`.
- Report verdicts now include `DUPLICATE`. Reports have `screenshotUrl`, `duplicateOf`, `reviewedBy` and richer `evidence`. Session `verdict` is `ACCEPTED` or `REJECTED`.
- Testers must stake the 0.50 USDC bond (`stakeBond` on the escrow) before `POST /api/tester-sessions`, otherwise the API returns 402.

### Phase 3 — Extensions (Sun 09:00–14:00, only if Phase 2 passed)

- Regression test file + GitHub issue for every verified bug.
- ENS on Sepolia: tester subnames with reputation records (the agent may edit only those records, via Enhanced Access Control) and an agent name with endpoint records.
- Paid re-verify after a fix (x402).

**Built to plug in from day one:** tester records keep an optional ENS name field, and reputation is already logged on HCS, so ENS only adds a writer.

### Phase 4 — Submission (Sun 14:00–20:00)

Onboard teams, run the Hedera submission validator, README, demo video (2–4 min), submit by 20:00 IST.

**Cut order if behind:** re-verify → GitHub issues → ENS → BotD → consumer payouts → auto-refund → slashing. **Never cut:** bug reproduction, Hedera payout, HCS log.

## Open questions and risks

The biggest risk is getting real paying teams in one day, not the code.

| Risk | Impact | Plan |
| --- | --- | --- |
| Few teams fund campaigns by Sunday | No real external revenue | Post in Discord Sat night; offer to install the package for teams; tiny budgets ($5–10) |
| Session-to-Playwright replay is flaky | Real bugs marked inconclusive | Up to 3 attempts; fall back to developer review with full evidence |
| Bots on the tester route | Fake consumer payouts | Turnstile + BotD, signed session tokens, bonds, AI behaviour review, limited slots |
| Judges read it as gamed revenue | Lose the prize | Payers must be unrelated accounts; show who paid on HashScan |
| Agent pays no input on Hedera | Fails a qualification rule | Buy a second-opinion check over x402 on Hedera for disputed verdicts |
| Logged-in apps | Agent cannot reach the bug | Developer provides a test account at campaign setup |

**Economics (decided)**

- **Agent fee:** 10% of each payout, charged to the developer on top (a $2 bug costs $2.20; the tester gets $2), plus a flat $0.05 per bug report whatever the verdict, covering Claude + browser cost (\~$0.02–0.03 per verification). Profit per verified $2 bug ≈ $0.22.
- **Tester bond:** 0.50 USDC once; 0.10 USDC slashed to the agent per NOT\_REPRODUCED report (pays for the wasted verification); no slash for INCONCLUSIVE; at zero the tester tops up before reporting again.
- **Default payouts (developer can change):** $0.25 per verified usage session; $1 / $2 / $5 per bug by severity (low / medium / high).
