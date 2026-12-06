# Progress log

Times IST, Sat 2026-12-05. Commit hashes on `main`.

## Before code
- Researched ETHGlobal Agentic Markets (online, Dec 3–10; deadline Sun Dec 6 12:00 ET = 22:30 IST), partners, past Hedera winners, Hedera socials/docs, webinars (Jake Hall: Hedera × Claude Code, trustless agentic economy; Kevin Jones: x402), Pascal's ideation session.
- Chose Hedera "Most Profitable Agent" on mainnet. Idea converged on qa-init (developers stake budgets, testers paid only for agent-verified bugs).
- PRD written (Claude Doc), teammate assigned UI + npm package.

## Phase 0, feasibility (11:27–12:55)
- `305a412` base repo · `fb6d332` rrweb record + Playwright replay of a planted bug · `dff580f` Hedera spike: escrow, payout, HIP-1215 self-scheduled refund, HCS all pass · `31f539e` LLM spike: Sonnet plans id-free steps, Haiku judges.
- Lessons: inject rrweb after load; DER keys from the portal; max tx fee 100 HBAR; mirror node for balances (BUSY on queries); compare against the tester's own errors, plus a control run.

## Phase 1, core on testnet (12:55–13:30)
- `0eec4d8` renamed to qa-init · `e54ce40` shared types · `3d48dea` CampaignEscrow (escrow e2e 11/11) · `92c4965` Hono API on Postgres · `bcea040` agent worker + Phase 1 e2e **11/11**: real bug paid 3 USDC, fake report slashed, verdicts on HCS.

## Phase 2, hardening on testnet (13:30–13:40)
- `1a4f115` chain-verified campaign registration + developer token, bond required, report cap, developer review, duplicate check, session rewards, real gas cost booking, mainnet-separate operator vars, P&L endpoint.
- `eddc652` HCS-14 UAID + profile topic (`0.0.11742152`).
- `869618f` EC2 deploy kit. Phase 2 e2e **16/16**.
- Mainnet funding questions (HashPack, SaucerSwap, native vs bridged USDC) answered; waiting on Irony.

## Robustness pass (14:56–15:30)
- New demo app Notely (login, 3 pages, 3 planted bugs, hidden injection text) + robustness matrix + failure-path e2e.
- Found and fixed: fee charged before verification; judge blind to visual bugs (→ screenshot); test-account placeholder confused the judge; payout cap used stale mirror balance (→ min of chain and own books); severity drifted high/medium (→ ordered rubric; model rejects `temperature`); duplicate Hedera SDK copy broke keys in scripts.
- `89e60a4`, `71c06db`. Results: matrix **33/33**, failures **7/7**, regression **16/16**.
- Claude spend $1.86 (mostly the matrix).

## Housekeeping (15:50)
- Added `context/` (PRD snapshot, architecture, decisions, deployments, runbook) and `progress/` (status, log, test results).

## Mainnet accounts (16:39–17:40)
- Irony swapped HBAR → 8 native USDC on SaucerSwap (HashPack showed 0 for a while; chain confirmed 8 USDC).
- HashPack exposes only the seed phrase, so the agent got its own account instead: ECDSA key generated on the buildbox (never printed), account `0.0.10978013` created by sending 2 HBAR to its public key (HashPack rejected EVM-address forms). Key verified against the account. Fees go to Irony's HashPack `0.0.10977610`.
- ED25519 key support + key/account check before deploys (`2b34c7b`).
- Regression on latest code: Phase 2 e2e **16/16** (`docs/progress/runs/phase2-e2e_2026-12-05_1740.log`, local only). DB backup in `data/backups/`.

## Mainnet live (17:56–18:10)
- Agent account funded with 100 HBAR + 5 USDC. Escrow deployed `0.0.10978020` (checks: token associated, agent = operator, treasury = Irony's HashPack). Topics `0.0.10978021` (verdicts) / `0.0.10978022` (ledger). Deploy cost ~49 HBAR (gas limit too generous; noted).
- HCS-14 identity on mainnet, profile topic `0.0.10978023`.
- Separate mainnet API (port 18791) + agent + DB `qa_init_mainnet`; testnet stack keeps running for tests.
- First real campaign: **9/9**. Real bug paid 1.5 USDC, fake report slashed, both verdicts on HCS. Treasury +$0.35, agent costs $0.05, profit $0.30. Log: `docs/progress/runs/mainnet-campaign_2026-12-05_1801.json`.
- **Phase 2 exit check passed.**

## Sunday 2026-12-06: the agent pays for its own inputs (09:00–10:15)
- x402 buyer for Hedera (`packages/x402`): the agent signs a payment only when the seller's terms pass its own rules (network, trusted facilitator, allowed asset, cap, never itself).
- Second opinion from a third party: on an undecided report the agent buys advice from Rhizo, another team's paid model endpoint found in the Blocky402 directory. Booked as ledger kind `INPUT_COST`.
- First purchase, testnet: agent `0.0.11727648` paid 5,962,743 tinybars (~$0.003) to `0.0.11716689`, [tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796529064.573361807), SUCCESS on the mirror node. No mainnet purchase yet.
- LLM treasury accounts created on the EC2 box (keys stay there): testnet `0.0.11756795`, mainnet `0.0.10979153`, both associated with USDC, 0 HBAR. Mainnet creation cost the agent ~2.0 HBAR in fees.
- One testnet / mainnet switch in the web app, defaulting to testnet, merged into `feature/web-app` (57 unit tests, production build, headless run of 7 pages on both networks).

## Sunday 2026-12-06: LLM treasury live on testnet (10:15–10:21)
- `apps/treasury`: a loopback gateway that owns the Claude key. The agent pays it on Hedera over x402 for every Claude call; it verifies the payment, checks its limits, calls Claude, then settles. Design and limits: `docs/treasury.md`.
- Live run on testnet, treasury on the desktop against the real facilitator and the real Claude API: fast (Haiku) $0.01 [tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796532651.041024806), strong (Sonnet) $0.05 [tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796532654.484315996), both answered. Treasury `0.0.11756795` holds 1.4008 HBAR from three paid calls; its books show $0.07 income against $0.0026 Claude cost.
- Found in that run: the default HBAR cap of 1 refused the strong tier (about 1.0006 HBAR); default raised to 3.
- Not yet (at 10:21): the worker's full report path through the treasury, the systemd units, anything on the EC2 box, any mainnet payment.

## Sunday 2026-12-06: both paid inputs on the server, testnet (10:22–10:30)
- PR #3 merged to `main`; code synced to the EC2 box; `qa-treasury` service installed for testnet (127.0.0.1:18795). Testnet-only settings live in systemd drop-ins, not in `.env`, so nothing applies to the mainnet services.
- Phase 2 end-to-end on the box with every Claude call paid through the treasury: **17/17**. 8 `LLM_COST` ledger rows, each with a Hedera transaction id, $0.20 paid by the agent to the treasury; treasury books: 8 calls, $0.20 income, $0.057 Claude cost, 0 unsettled. Treasury `0.0.11756795` holds 5.40 HBAR.
- Second opinion bought on the box for report `r_127a35b3a4347aea`: $0.0031 to the third-party seller, [tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796533200.694614596), ledger topic message #40, `INPUT_COST` now in `/api/agent/pnl`.
- Open point: at $0.01 / $0.05 per call the agent's booked LLM cost per report (about $0.06) is above the $0.05 report fee. The treasury prices are settings and should sit near real Claude cost.
- Mainnet: treasury and second opinion are still switched off there; no mainnet payment yet.

## Sunday 2026-12-06: prices lowered, mainnet switched on (10:35–10:40)
- Treasury prices set near real Claude cost on both networks: fast (Haiku) $0.008, strong (Sonnet) $0.015. A testnet call at the new price settled ([tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796533778.241881846)).
- Mainnet: `qa-treasury-mainnet` running on 127.0.0.1:18796, paying account `0.0.10978013` allowed, treasury `0.0.10979153`. The mainnet agent now pays the treasury for Claude calls (USDC first, HBAR otherwise) and buys a third-party second opinion on undecided reports.
- Quote checked on mainnet: strong = 0.015 USDC or about 0.30 HBAR. No mainnet payment has happened yet; the first one comes with the next mainnet report.

## Sunday 2026-12-06: web app on main and live (10:40–10:48)
- PR #6: web app, tester package, demo shop with the package, and the testnet / mainnet switch are on `main`. The books page shows the inputs the agent pays for (treasury-paid model calls, second opinions bought over x402). All suites on `main` pass (169 tests).
- Web app live at https://app.35-154-253-246.sslip.io as its own service on the EC2 box (`qa-web`), deployed with `deploy/deploy-web.sh` without touching the backend. Every page answers 200 on both networks; headless run at desktop and phone width shows no page errors and no sideways scroll.
- Not yet verified with real keys: wallet steps on the new-campaign form, the developer review buttons, the tester package against the live API.

## Sunday 2026-12-06: the tester flow works end to end from a public link (10:48–10:54)
- Try-it shop live at https://try.35-154-253-246.sslip.io: the demo shop with the tester package installed, for a fresh testnet campaign `c_78496c865e0b2ac3` (chain #19, 20 test USDC, 24 h) with five testers whose bonds are already staked (`apps/agent/scripts/create-demo-campaign.mjs`; ids and keys only on the box).
- First live run of the tester package against the real API and agent (`examples/demo-shop-tester/scripts/live.mjs`, a normal browser window under a virtual screen): sign in at `/tester`, recording pill, three event batches accepted, report sent, session ended. The agent replayed it, returned **REPRODUCED (high)** and paid the tester ([tx](https://hashscan.io/testnet/transaction/0.0.11727648@1796534640.845560864), verdicts topic #41), with its Claude calls paid through the treasury.
- A headless browser is refused at sign-in ("This browser looks automated"), as intended.
- Still not verified with real keys: wallet steps on the new-campaign form and the developer review buttons in the web app.

## Sunday 2026-12-06: own domain behind Cloudflare (10:55–11:17)
- https://qa-init.lowoniron.dev is live: web app at `/`, mainnet API at `/mainnet`, testnet API at `/testnet`. Cloudflare proxy on, origin certificate on the box, the older sslip.io addresses still work.
- Web app and try-it shop rebuilt against the new API addresses. Headless run of 7 pages at desktop and phone width: all 200, no page errors, API calls go to the new domain.
- Tester flow re-run with the shop calling the API through Cloudflare: session, three event batches, report and session end all accepted; the agent answered **DUPLICATE** (same bug as the first run's paid report), verdicts topic #42.
- Page titles no longer repeat the site name.

## Sunday 2026-12-06: README, public repo, audit and fixes, new look (11:20–14:12)
- README with the economic model and known limits, planning files under `docs/planning/`; the repo is public.
- Full audit in three parts (web app, tester flow and API, money). Worst finding: the agent wrote a verdict to the database after publishing it, so a publish failure after a payout reopened the report and a developer could pay it again.
- Backend fixes (PR #17): the outcome is stored before publishing and a publish failure is only recorded; reports carry what was really paid and charged; reviews are refused for reports the agent never checked and for inactive campaigns; tester input is bounded; no report and no fee on an empty session; the duplicate check fences tester text; jobs a crash left running are closed and never re-run; paid model calls with no answer are still booked. New endpoints: a tester's reports, a developer's campaigns.
- Phase 2 end-to-end on the server, testnet, on the new backend: **18/18**, including a new check that a report carries the paid amount and the fee. Both networks run the new code.
- Web fixes (PR #20): a capped payout shows the real amount, unchecked reports no longer ask for a decision, fee wording is true, local test runs are grouped apart, stuck reports say so. New: only my campaigns, a tester's own reports, bond staking from `/test`.
- New look (PRs #19, #21): the web app and the tester package's UI moved to a light theme with hairline cells, square corners and monospace labels. Public site checked headless: 13 pages at two widths, all 200, no page errors, no sideways scroll.
- Tester flow re-run on the rebuilt try-it shop with a fresh tester: sign-in, recording, report and session end accepted; verdict **DUPLICATE**, as expected.
- Not verified: the publish-failure and crash-recovery paths live (unit tests only), bond staking and campaign funding with a real wallet, any mainnet payment by the agent.
- Open from the audit, listed in the README: campaign registration does not prove the caller controls the funding account; the demo's bot check uses Cloudflare's test keys.

## Sunday 2026-12-06: logo, and a wallet run of the web app on testnet (14:15–17:55)
- Logo (PRs #23, #24): square brackets around a pixel tick, as the header mark, tab icons and share image.
- Web app driven by a script with an injected wallet on testnet (`apps/agent/scripts/web-wallet-e2e.mjs`, a throwaway account): the install check, wallet connect and the USDC allowance step work through the site's own wallet code (tx `0x32b7dbf6…55fe`).
- Not reached in that run: creating the campaign, staking a bond and the developer's Pay button. The testnet agent account ran short of test HBAR for the setup; the run resumes after a faucet top-up.
- Still not verified: any mainnet payment by the agent.

## Sunday 2026-12-06: the web app's wallet steps on testnet, after the top-up (18:05–18:45)
- Same script, clean run from a fresh throwaway account: **12 of 14 checks**, no page errors.
- Funding a campaign from the form works end to end: install check, connect, allowance, `createCampaign`, registration with the API. Campaign `c_cf767df7bd87d8c4`, chain #26, 5 test USDC left the wallet.
- Staking from the tester page works: register, connect, allowance, stake; 0.5 test USDC bond in the escrow.
- The agent verified a real bug on that campaign (REPRODUCED, high), and the developer's Pay button on the campaign page reached the API: the report moved from DUPLICATE to REPRODUCED (low), verdict topic message 56.
- The two failed checks are the payouts. The script used one account as both developer and tester, and the escrow refuses to pay a campaign's own developer (`NotAllowed`). The reports are recorded with nothing paid, which is the intended result for that case. A payout after a developer's decision is covered by the phase 2 suite through the API, not yet from the page with two separate accounts.
- Hedera's testnet mirror node and public RPC ran several minutes behind during these runs; earlier attempts failed on that, not on the site.

## Sunday 2026-12-06: Bitcoin (Tachi Signet) as a settlement rail (17:50–19:25)
- First as a script (PR #25): the escrow's rules on Tachi Signet, with the agent's real verifier judging a real bug and a fake report and settling both on-chain; 8 of 8 checks, links in `docs/tachi.md`.
- Then as part of the product (PR #29): a campaign has a rail, `hedera` or `tachi`. One API, one agent, one web app and one set of books serve both; the agent verifies as before and settles on the campaign's rail. Verdicts and ledger entries of both rails go to the Hedera topics. The rail is on for the testnet stack only.
- Live run through the testnet API and worker on the server, 7 of 7: campaign `c_f3688f080b1a5655` funded on Tachi with the command-line tool (chain #3, 6 test USDC), a real bug REPRODUCED (high) and paid 3 test USDC on Tachi (tx `63613923…e886`), the verdict on the Hedera verdict topic (message 57), a fake report NOT_REPRODUCED with the Tachi bond slashed.
- The site shows the rail on campaign lists and pages, links Tachi transactions to the Tachi explorer, offers the Tachi rail in the campaign form on testnet, and lets a tester save a Tachi address. Checked headless at two widths: 7 pages, no page errors.
- Limits: Tachi signs with Bitcoin keys, so funding and staking on that rail use the command-line tool, not a browser wallet; the test token is minted by the agent; a Tachi campaign's leftover budget is refunded by a command, not by itself.

## Sunday 2026-12-06: every wallet and review step driven from the pages (19:30–19:45)
- `apps/agent/scripts/web-wallet-e2e.mjs` now uses two throwaway testnet accounts, a developer and a tester, and also covers Reject and the Tachi rail's screens. Run on the server against the live site: **17 of 18**, no page errors.
- Hedera: campaign funded from the form (`c_ba924634cf4a994e`, chain #29), tester registered and bonded from the tester page, a real bug verified and paid by the agent, the developer's Pay from the campaign page paid the tester 1 test USDC, the developer's Reject closed a report unpaid.
- Tachi rail: campaign #4 funded with the command-line tool and registered through the form's Bitcoin option (`c_8a1141e088174f39`); a tester saved a Tachi address from the tester page.
- The one failed check read the new Tachi campaign's page before it had loaded; a separate headless check shows the rail tag there, and the script now waits for it.

## Sunday 2026-12-06: tester package release and demo video (20:10–21:50)
- The tester package is a GitHub release asset (`tester-package-v0.1.0`), so it installs with one `npm install <release url>`. Checked in an empty folder: 15 packages added, `import { init } from 'qa-init'` works, and `init` outside a browser does nothing.
- Demo video scenes were recorded on testnet from the live site with an injected test wallet: a developer funds campaign `c_aae8bdfecbb1ffd1` (on-chain #30), a tester stakes a bond, starts a session from qa-init's tester page, and reports the planted checkout bug; the agent returned REPRODUCED (high) and paid 3 test USDC (`0.0.11727648@1796569511.287027179`).
- The try-it shop now serves that campaign; the earlier try-it campaign `c_78496c865e0b2ac3` is marked `TEST_RUN` in the testnet database.
- The recording script and video files stay local and are ignored by git (PR #35).

## Sunday 2026-12-06: tester sign-in moved to qa-init's own site (19:46–20:05)
- Why: the package showed the Cloudflare person check on the developer's host, and a Turnstile key is tied to a list of hostnames, so every project would have needed its host added to our widget.
- Now (PR #33): a tester presses Start session on qa-init's tester page, passes the person check there, and the browser is sent to the app with a one-time pass (120 s, single use, bound to the campaign and its host). The package redeems it and starts recording; it shows no form and loads no Turnstile. The old in-app form stays as an option for local development; the API route without `handoff` is unchanged.
- Live on the testnet stack, in a browser window on the server: pass handoff, redeem, recording, report, session end, and the agent's verdict (DUPLICATE, as expected for an already-paid bug). Then the real click path from the tester page: person check passed on our site, landed in the try-it shop, pass gone from the address bar, recording pill showing, no Turnstile request on the shop.
- An automated browser without the normal-window flag was refused at redeem (403) by the bot detector, as intended.
- Seven campaigns left by my wallet test runs were marked `TEST_RUN` in the testnet database so the open list shows only real ones.
- README: a prize-rule checklist with links to verify each row (PR #32).

## Saturday 2026-12-05, late
- 18:36 check: HIP-1215 auto-refund ran on mainnet. Campaign #1 Ended, 1.25 USDC returned to the developer, float cost ~0.10 HBAR. Full mainnet lifecycle (fund → verify → pay/slash → HCS → refund) proven.
