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
cd spikes/hedera && npm i && node run.mjs   # needs ~/.tester-agent/.env
```

Result (Dec 5, testnet) — all passed:
- escrow 0.0.11741289 associated the token itself (rc 22)
- developer approve + fund: SUCCESS; agent payout to tester: SUCCESS (tester balance 5000000)
- contract scheduled its own refund via HIP-1215 (rc 22); network ran it ~20s later, refunded 45000000
- HCS topic 0.0.11741304: message submitted and read back from the mirror node

Notes: set client max tx fee to 100 HBAR (token create ~ $1 = ~22 HBAR at today's price);
read balances from the mirror node (AccountBalanceQuery returned BUSY on testnet).

## llm/ — Bedrock turns a messy session into steps + judges the verdict

Status: waiting for Bedrock region + model access.
