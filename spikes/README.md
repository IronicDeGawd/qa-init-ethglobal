# Phase 0 spikes

Throwaway checks for everything the project depends on. Each folder runs on its own.

## replay/ — record a tester session, agent reproduces the bug

```
cd spikes/replay && npm i && npx playwright install chromium
node record.mjs     # simulated tester session on demo page, recorded with rrweb
node extract.mjs    # rrweb events -> replay steps (no LLM)
node replay.mjs     # fresh browser, normal URL -> REPRODUCED
node replay.mjs --control   # coupon step removed -> NOT_REPRODUCED
```

Result (Dec 5): 26 events recorded; steps extracted exactly (fill coupon, 3x add, checkout);
agent reproduced the tester's error in its own browser; control run did not.

Notes: start rrweb after load (script tag), not via an init script — the init-script version hung page load.
Launch Chromium with `--no-proxy-server` on the buildbox.

## hedera/ — escrow, self-scheduled refund (HIP-1215), HCS (testnet)

```
cd spikes/hedera && npm i && node run.mjs   # needs .env at the repo root
```

Result (Dec 5, testnet) — all passed:
- escrow 0.0.11741289 associated the token itself (rc 22)
- developer approve + fund: SUCCESS; agent payout to tester: SUCCESS (tester balance 5000000)
- contract scheduled its own refund via HIP-1215 (rc 22); network ran it ~20s later, refunded 45000000
- HCS topic 0.0.11741304: message submitted and read back from the mirror node

Notes: set client max tx fee to 100 HBAR (token create ~ $1 = ~22 HBAR at today's price);
read balances from the mirror node (AccountBalanceQuery returned BUSY on testnet).

## tachi/ — Signet wallet to escrow calls on Tachi (separate test deployment)

See `tachi/README.md`. `status.mjs` is read-only. `deposit.mjs --yes` and `core.mjs --send` move Signet test
coins and are run by the owner. Dry run (Dec 6, no key): both deploys fit Tachi's 1,000,000 gas cap
(TestUSDC 404,922, escrow 843,856), and the full flow passes 9/9 end-state checks on a local anvil.

## llm/ — Claude turns a session into steps (no element ids) and judges the verdict

```
cd spikes/llm && npm i && node verify.mjs "<bug report>"   # reuses replay/out/session.json
```

Models: Sonnet (claude-sonnet-5-5) plans steps, Haiku (claude-haiku-5-5) judges. Hard $50 cap in `llm.mjs`
(conservative prices, ledger in data/llm-spend.json).

Result (Dec 5):
- real report -> REPRODUCED (agent saw the error itself after coupon + 3 adds + checkout)
- fake report ("count jumps to 2, charges $8") -> NOT_REPRODUCED
- replay failure (bad selector) -> INCONCLUSIVE, never a false pay
- per verification: ~$0.015-0.02, ~5-8 s (Sonnet ~2.5-6 s, Haiku ~1-4 s); total spike spend ~$0.10

Lessons: keep repeated clicks when compacting; tell Sonnet the allowed selector forms; give the judge input
values; define the three verdicts explicitly (replay ran + symptom absent = NOT_REPRODUCED).
