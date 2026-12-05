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

Status: written, compiles (solc 0.8.39). Waiting for testnet operator account.

## llm/ — Bedrock turns a messy session into steps + judges the verdict

Status: waiting for Bedrock region + model access.
