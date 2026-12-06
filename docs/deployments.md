# Deployments

Machine-readable source: `contracts/deployments/<network>.json` (the agent and API read it). This file is for people.

## Hosted services (EC2, ap-south-1, since 2026-12-05)

| What | URL |
| --- | --- |
| **Web app** (landing, books, campaigns, tester home) | **https://qa-init.lowoniron.dev** |
| **Mainnet API** | **https://qa-init.lowoniron.dev/mainnet** |
| **Testnet API** | **https://qa-init.lowoniron.dev/testnet** |
| Mainnet API (direct, older address) | https://api.35-154-253-246.sslip.io |
| Testnet API (direct, older address) | https://testnet.35-154-253-246.sslip.io |
| Demo shop (planted checkout bug) | https://shop.35-154-253-246.sslip.io |
| Demo notes app "Notely" | https://notes.35-154-253-246.sslip.io |
| Web app (direct, older address) | https://app.35-154-253-246.sslip.io |
| Try-it shop: the demo shop with the tester package installed, testnet campaign `c_78496c865e0b2ac3` (chain #19, 20 test USDC, ends 2026-12-07 10:50 IST); tester sign-in at `/tester` | https://try.35-154-253-246.sslip.io |

One box runs Postgres, both API + agent pairs, the two LLM treasury gateways (loopback only), the web app (systemd)
and Caddy for HTTPS; the backend is set up by `deploy/setup-ec2.sh`. The hostnames are sslip.io names for the box's
fixed IP. The web app is its own service (`qa-web`, port 18800) and is deployed on its own with
`deploy/deploy-web.sh`, which never restarts the backend services.

`qa-init.lowoniron.dev` sits behind Cloudflare (proxy on, SSL mode Full (strict), origin certificate on the box).
One domain, three routes: the web app at `/`, the APIs at `/mainnet` and `/testnet` (the prefix is stripped before
the request reaches the API). The demo apps keep their direct sslip.io addresses on purpose: they stand in for a
developer's own app, and the agent's browser must be able to open them without a bot challenge.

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
| LLM treasury (the agent pays it for its Claude calls; ECDSA, key only on the EC2 box) | `0.0.11756795` | https://hashscan.io/testnet/account/0.0.11756795 |

Deployed 2026-12-05 12:57 IST. Phase 0 spike (separate, obsolete): escrow `0.0.11741289`, topic `0.0.11741304`.

## Mainnet (LIVE since Sat 2026-12-05 17:58 IST)

| What | ID | Link |
| --- | --- | --- |
| CampaignEscrow | `0.0.10978020` (`0x…a782e4`) | https://hashscan.io/mainnet/contract/0.0.10978020 |
| USDC (Circle native) | `0.0.456858` | https://hashscan.io/mainnet/token/0.0.456858 |
| Fee treasury (Irony's HashPack, ED25519) | `0.0.10977610` | https://hashscan.io/mainnet/account/0.0.10977610 |
| Verdicts topic | `0.0.10978021` | https://hashscan.io/mainnet/topic/0.0.10978021 |
| Ledger topic | `0.0.10978022` | https://hashscan.io/mainnet/topic/0.0.10978022 |
| Agent profile topic (HCS-14) | `0.0.10978023` | https://hashscan.io/mainnet/topic/0.0.10978023 |
| Agent operator (= escrow `agent`) | `0.0.10978013` (`0x806c6dbf…c1ee`, ECDSA, key only on the buildbox) | https://hashscan.io/mainnet/account/0.0.10978013 |
| Agent UAID | `uaid:aid:9734LqDiLk9Bhjmg…cZ;uid=verifier;registry=qa-init;nativeId=hedera:mainnet:0.0.10978013` | |
| LLM treasury (the agent pays it for its Claude calls; ECDSA, key only on the EC2 box) | `0.0.10979153` | https://hashscan.io/mainnet/account/0.0.10979153 |

Contract checks after deploy: token associated (rc 22), `agent` = operator, `treasury` = 0.0.10977610, 10 HBAR float for scheduled refunds.
Deploy cost ≈ 49 HBAR (~$2.2): bytecode upload ~22 HBAR + create 26 HBAR (4M gas limit, 1.8M used; a tighter limit would save ~10 HBAR next time).

**First real campaign (chain #1, 17:59–18:08 IST), 9/9:** demo developer `0.0.10978024` funded 3 USDC
([tx](https://hashscan.io/mainnet/transaction/0.0.10978024@1796473912.792179255)); demo tester `0.0.10978025` bonded 0.50
([tx](https://hashscan.io/mainnet/transaction/0.0.10978025@1796473935.121537468)); real bug REPRODUCED (high) → paid 1.5 USDC
([tx](https://hashscan.io/mainnet/transaction/0.0.10978013@1796473966.901537387)); fake report NOT_REPRODUCED → bond slashed 0.10;
verdicts on HCS `0.0.10978021` #1, #2. Treasury received $0.35. Agent costs $0.050 (Claude $0.032, gas + HCS $0.019) → profit **$0.30**.
Demo account keys: `data/mainnet-demo-accounts.json` (0600, gitignored) for sweeping funds back. **Auto-refund confirmed:** at ~18:31 IST the network ran the contract's own scheduled `refund(1)`; campaign status Ended, unspent **1.25 USDC** back on the demo developer (3 − 1.5 payout − 0.25 fees; the slash came from the bond, not the budget). The scheduled call cost the contract ~0.10 HBAR from its float (9.90 HBAR left).

## Measured costs (testnet, same fee schedule as mainnet)

| Action | Cost |
| --- | --- |
| Developer funds a campaign (approve + createCampaign incl. scheduling the refund, 1.53M gas) | ~4 HBAR (~$0.18) |
| Agent payout (82k gas) / report fee (57k) / slash (50k) | ~$0.004–0.006 each (confirmed on mainnet) |
| HCS message | ~$0.0008 |
| Claude per verified report (Sonnet plan + Haiku judge with screenshot) | ~$0.02 |
