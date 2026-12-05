# Decisions

Newest last. Each line: what, why. Change a decision by adding a new line, not by editing an old one.

## Product
- **Prize target: Hedera "Most Profitable Agent" on mainnet.** Judge (Jake Hall) favours real external revenue, a sensible business, mainnet.
- **Idea: qa-init**, real testers, AI-verified bugs, paid only for proof. Came from research on past winners + Hedera's own messaging, not invented; rejected copies of existing projects.
- **Web apps only for now**; Android/iOS on the roadmap (would need device farms).
- **Agent tests the normal URL, never `/tester`**: bot protection on `/tester` can't block the agent; if the agent can't verify, the developer reviews.
- **Name: qa-init** (`npx qa-init`).
- **ENS only after the Hedera core works** (Phase 3), kept pluggable (tester `ens_name` field, reputation already on HCS).

## Economics
- 10% fee on every payout, charged on top to the developer, + $0.05 flat per verified report.
- Tester bond 0.50 USDC; 0.10 slashed per NOT_REPRODUCED; no slash for INCONCLUSIVE or DUPLICATE.
- Session reward once per tester per campaign, only for genuine exploration (rules + Haiku).
- Payout capped at the remaining budget; a verified bug with no budget left is recorded as unpaid.

## Tech
- **Claude API, Sonnet (replay planning) + Haiku (verdict, dedupe, session review) only; $50 hard cap in code.** Earlier Bedrock/OpenRouter plan dropped.
- **API is a separate Hono service** next to the agent on EC2, so it never collides with the teammate's Next.js `apps/web`.
- **Postgres + a jobs table** (no Redis, no pg-boss).
- **Allowances + code caps instead of Hedera Agent Accounts** (not on mainnet until Q2 2027). **HCS-14 for identity** (ERC-8004 not on Hedera mainnet). Hooks (HIP-1195) not live.
- **Escrow schedules its own refund** via HIP-1215 at creation; contract holds HBAR to pay that gas.
- **Mainnet uses separate operator env vars** so a testnet key can never sign mainnet txs.
- **rrweb injected after page load** (init-script injection hung page loads in Phase 0).
- **Verify before charging the report fee**: if the agent fails, the developer isn't charged.
- **No automatic retries of money actions**: a retry could pay twice; failures are flagged on the report and HCS.
- **Judge sees the agent's final screenshot**: text alone missed visual bugs.
- **Fixed severity rubric**: this model rejects `temperature`, and severity drives payouts.
- **Scripts take Hedera SDK classes from `@qa-init/hedera`**: a second SDK copy (pulled in by the HCS-14 SDK) doesn't recognise keys from the first.

- **Mainnet demo accounts keep their funds** (developer `0.0.10978024`, tester `0.0.10978025`) for further tests and the demo video; keys in `data/mainnet-demo-accounts.json` (gitignored). Not swept back.

## Open
- Vague reports ("something is off") currently get NOT_REPRODUCED → slashed. Keep, or route to INCONCLUSIVE (no slash)? Waiting on Irony.
- Prize rule: the agent must pay for at least one input on Hedera. Plan: x402 second-opinion check via Blocky402 (Phase 3).
