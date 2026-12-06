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

## Sunday 2026-12-06: the agent pays for its own inputs (09:00–10:20)
- x402 buyer for Hedera (`packages/x402`): the agent signs a payment only when the seller's terms pass its own rules (network, trusted facilitator, allowed asset, cap, never itself).
- Second opinion from a third party: on an undecided report the agent buys advice from Rhizo, another team's paid model endpoint found in the Blocky402 directory. Booked as ledger kind `INPUT_COST`.
- First purchase, testnet: agent `0.0.11727648` paid 5,962,743 tinybars (~$0.003) to `0.0.11716689`, [tx](https://hashscan.io/testnet/transaction/0.0.7162784@1796529064.573361807), SUCCESS on the mirror node. No mainnet purchase yet.
- LLM treasury accounts created on the EC2 box (keys stay there): testnet `0.0.11756795`, mainnet `0.0.10979153`, both associated with USDC, 0 HBAR. Mainnet creation cost the agent ~2.0 HBAR in fees.
- In progress: the treasury gateway that owns the Claude key and is paid per call by the agent; one testnet / mainnet switch in the web app (branch `feature/web-network-switch`).
- 18:36 check: HIP-1215 auto-refund ran on mainnet. Campaign #1 Ended, 1.25 USDC returned to the developer, float cost ~0.10 HBAR. Full mainnet lifecycle (fund → verify → pay/slash → HCS → refund) proven.
