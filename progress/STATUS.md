# Status

_Updated: Sat 2026-12-05 ~16:00 IST. Submission: Sun 2026-12-06, target 20:00 IST (hard deadline 22:30 IST)._

## Phase
| Phase | State |
| --- | --- |
| 0 Feasibility | ✅ done (12:55) |
| 1 Core on testnet | ✅ done (13:30), exit check 11/11 |
| 2 Harden + mainnet | 🟡 testnet hardening done (16/16, robustness 33/33, failures 7/7); **mainnet blocked on Irony** |
| 3 Extensions (ENS, regression tests, GitHub issues, x402 re-verify) | ⏳ not started |
| 4 Submission | ⏳ not started |

## Blocked on Irony
- [x] Mainnet agent account `0.0.10978013` created, key on buildbox, verified.
- [ ] Send ~58 HBAR + 5 USDC to `0.0.10978013`.
- [ ] EC2 instance (Ubuntu, ports 22/443, SSH) + domain, or decide to run from the buildbox for the demo.
- [ ] Policy: vague reports → keep NOT_REPRODUCED (slash) or INCONCLUSIVE (no slash)?
- [ ] Public GitHub repo `qa-init` + add teammate (then Claude pushes).
- [ ] Register npm name `qa-init`; set $50 spend limit in the Anthropic Console.

## Next (Claude)
1. Mainnet: deploy escrow + topics, register HCS-14 identity, run one small real campaign (exit check: paid out, visible on HashScan).
2. Deploy API + agent (EC2 or buildbox), public HTTPS URL for the teammate's dashboard and the package.
3. Phase 3: x402 second-opinion purchase (prize rule: agent pays for an input on Hedera), GitHub issue per verified bug, regression test per bug, ENS (Sepolia).
4. Phase 4: README, Hedera submission validator, demo video script.

## Teammate (parallel)
Dashboard (`apps/web`) + tester package against `packages/types`. Integration still untested: real recorder, real Turnstile keys.

## Budget
Claude spend: $1.86 of $50 (mostly the robustness matrix). Testnet HBAR on operator: plenty (~550).
