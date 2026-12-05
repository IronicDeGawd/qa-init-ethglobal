# Deployments

Machine-readable source: `contracts/deployments/<network>.json` (the agent and API read it). This file is for people.

## Testnet (live, used by all tests)

| What | ID | Link |
| --- | --- | --- |
| CampaignEscrow | `0.0.11741687` (`0x…b329f7`) | https://hashscan.io/testnet/contract/0.0.11741687 |
| Test USDC (tUSDC, 6 dp) | `0.0.11741683` | https://hashscan.io/testnet/token/0.0.11741683 |
| Fee treasury | `0.0.11741684` (key not stored; receive-only) | |
| Verdicts topic | `0.0.11741688` | https://hashscan.io/testnet/topic/0.0.11741688 |
| Ledger topic | `0.0.11741689` | https://hashscan.io/testnet/topic/0.0.11741689 |
| Agent profile topic (HCS-14) | `0.0.11742152` | https://hashscan.io/testnet/topic/0.0.11742152 |
| Agent operator (= escrow `agent`) | `0.0.11727648` | |
| Agent UAID | `uaid:aid:45DB5FNP…7whCL;uid=verifier;registry=qa-init;nativeId=hedera:testnet:0.0.11727648` | |

Deployed 2026-12-05 12:57 IST. Phase 0 spike (separate, obsolete): escrow `0.0.11741289`, topic `0.0.11741304`.

## Mainnet (accounts ready, contract not deployed yet)

| What | ID | Notes |
| --- | --- | --- |
| Agent operator (will be escrow `agent`) | `0.0.10978013` | ECDSA key generated on the buildbox, only in `~/.qa-init/.env`; created 17:34 IST by sending to its public key |
| Agent EVM address | `0x806c6dbf3aef0b0a8459472ebb82180d71e8c1ee` | |
| Fee treasury | `0.0.10977610` | Irony's HashPack account (ED25519); holds native USDC |
| USDC | `0.0.456858` | Circle native (not the bridged `USDC[hts]` 0.0.1055459) |

Waiting on: ~58 HBAR + 5 USDC sent to `0.0.10978013`.

Steps when ready (see runbook): `HEDERA_NETWORK=mainnet node contracts/scripts/deploy.mjs` →
`HEDERA_NETWORK=mainnet node apps/agent/scripts/register-identity.mjs` → small real campaign → fill this table.

## Measured costs (testnet, same fee schedule as mainnet)

| Action | Cost |
| --- | --- |
| Developer funds a campaign (approve + createCampaign incl. scheduling the refund, 1.53M gas) | ~4 HBAR (~$0.18) |
| Agent payout (82k gas) / report fee (57k) / slash (50k) | ~$0.004–0.006 each |
| HCS message | ~$0.0008 |
| Claude per verified report (Sonnet plan + Haiku judge with screenshot) | ~$0.02 |
