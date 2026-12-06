# Plan: frontend build (apps/web + tester package), orchestrated

Status 2026-12-06 ~00:20 IST: foundation committed on `feature/web-app`; helpers build the rest in worktrees.
Owner decisions: look = version 3 ("Checked reports"); "theme and basic structure are liked, the layout must be
better, and the dashboard (campaign view etc.) must be crystal clear for someone who does not get it"; main session
is planner/orchestrator, up to 3 `claude -p --model opus` helpers do the work in git worktrees, orchestrator cleans
each worktree when its task is done. Submission: Sun 2026-12-06 22:30 IST (target 20:00).

## Read first (every helper)
- Design pages (static HTML, the approved look): `/project/qa-init-ethglobal-agentic-market/context/design-demos/`
  `designer-linear.html` (landing), `dashboard-campaign.html`, `dashboard-new-campaign.html`, `dashboard-tester.html`,
  `dashboard-ledger.html`, `tester-route.html`, shared tokens `v3.css`, spec `spec.md`.
- Product: `docs/PRD.md` (personas, user flows, UI table, teammate brief), `docs/architecture.md` (API list,
  money flow, verdicts), `packages/types/index.ts` (API shapes), `apps/api/src/server.mjs` (the truth),
  `apps/agent/scripts/phase2-e2e.mjs` (every API call of both flows, in order, with payloads).
- Rules: `context/research/hackathon-rules.md`, `context/research/frontend-references.md`.
- Next.js here is 16.5 with `cacheComponents: true`: read `apps/web/AGENTS.md` and the matching guide under
  `apps/web/node_modules/next/dist/docs/` before writing data fetching or route code.

## Personas (design for these four, in their words)
- Developer: solo hackathon builder, shipped in 48 h, pays. Not necessarily crypto-native. Needs to know at a
  glance: is it running, did anything need me, where did my money go.
- Tester: QA-minded, stakes a bond, reports bugs, wants to know what they earned and why a report failed.
- Consumer: crypto-curious, least technical, just uses apps and earns per genuine session. Today the API still
  requires the bond for a session (402 without it); say so plainly, do not hide it.
- Judge (Hedera): wants the agent's revenue, costs and profit in ten seconds, with proof links.

## Clarity rules (the owner's main ask)
- Every screen starts with one sentence that says what is going on, in plain words, before any table.
- Group by what the reader has to do: "Needs you" → "In progress" → "Done". Use `groupReports`.
- Every report row carries `plainOutcome(report)`: what the agent found and what happened to the money.
- Money is shown as one split of the budget (to testers / to the agent as fees / left), not as loose numbers.
  Use `splitBudget`.
- Define a term the first time it appears on a screen (bond, slash, escrow, verdict) in a short inline `Explain`.
- No jargon labels as the only label: "Not reproduced" always sits with its sentence.
- Empty and loading states say what will appear and what to do next.
- Copy: sentence case, active voice, buttons say what they do, no "→" suffix, no all-caps labels, no middle-dot
  strings, no emoji, no invented numbers. Sample data must be labelled as sample.

## Foundation already in the repo (do not rewrite; extend only if needed and say so)
- `apps/web/src/app/globals.css`: tokens (`bg-bg`, `bg-panel`, `bg-raise`, `border-line`, `text-mute`, `text-dim`,
  `text-violet`, `text-ok|no|wait|info`), fonts Geist / Geist Mono via `layout.tsx`.
- `apps/web/src/lib/reports.ts` (+ tests): `plainOutcome`, `groupReports`, `splitBudget`, `VERDICT_LABEL`,
  `VERDICT_TONE`.
- `apps/web/src/components/ui.tsx`: `Card`, `Stat`, `Button`, `ButtonLink`, `Mono`, `Usdc`, `VerdictTag`,
  `HashScanLink`, `Explain`.

## API (backend is live; frontends only need the URL)
- Testnet `https://testnet.35-154-253-246.sslip.io`, mainnet `https://api.35-154-253-246.sslip.io`.
  Env: `NEXT_PUBLIC_API_TESTNET`, `NEXT_PUBLIC_API_MAINNET` with those defaults. CORS allows any origin.
- Demo apps: `https://shop.35-154-253-246.sslip.io`, `https://notes.35-154-253-246.sslip.io`.
- Tester registration returns `testerKey` once; sessions need `testerId` + `testerKey`.
- No endpoint returns raw session events; evidence = `report.evidence` + `report.screenshotUrl`.
- Wallet / contract calls: EVM path (Hedera JSON-RPC, chain id 296 testnet / 295 mainnet; verify before use);
  ABI in `contracts/deployments/CampaignEscrow.abi.json`, addresses via `GET /api/agent`.

## Work split
- H1 `feature/web-developer`: app shell + navigation by persona, campaign view (`/campaigns/[id]`, live from the
  API with a labelled sample fallback at `/campaigns/sample`), campaigns list, new-campaign form (wallet steps may
  be stubbed behind a clear "not wired yet" state if time runs out; the API registration call must be real).
- H2 `feature/web-public`: landing page (`/`), agent books (`/books`, live from `GET /api/agent/pnl` + `/api/ledger`
  for both networks), tester home (`/test`: register, key shown once, bond status, open campaigns, my reports).
- H3 `feature/tester-sdk`: `packages/tester-sdk` (published name `qa-init`): `/tester` page, rrweb recorder started
  after load, floating pill, report dialog, session token handling; install it into a copy of the demo shop under
  `examples/` so the full flow can be tried against the testnet API.
- Orchestrator: reviews, merges helper branches into `feature/web-app`, runs build + tests + a headless visual
  check, removes each worktree after its branch is merged, opens the PR to `main`.

## Rules for helpers
- Work only inside your worktree and only in the paths your brief lists. Never touch `.env`, `data/`, `context/`,
  `deploy/`, `contracts/`, `apps/api`, `apps/agent`, or another helper's paths. No network deploys, no wallet keys,
  no mainnet transactions.
- Commits: conventional (`feat(web): ...`), one logical unit each, body says what changed and what was tested.
  No AI attribution of any kind, no `Co-Authored-By`. Do not push, do not open PRs, do not merge.
- Before each commit: `corepack pnpm --filter @qa-init/web build` (or the package's own build) and its tests pass.
  New logic gets unit tests (`node --test`); UI glue does not.
- Accessibility floor: real buttons / links / labels, visible focus, 4.5:1 text contrast, works at 390 px wide.
- Finish by writing `HANDOFF.md` at the worktree root: what was built, routes, what is stubbed, how it was
  verified, anything the orchestrator must decide. Keep it under 60 lines.
