# qa-init on Bitcoin (Tachi Signet)

A second **settlement rail** for qa-init on **Tachi**, an EVM that runs on Bitcoin (here: Bitcoin Signet, test
coins only). Same idea as on Hedera: a test-token escrow where an AI agent is the designated evaluator. It approves
(pays) or rejects (slashes) each bug report after checking it in its own browser. With the rail switched off
(mainnet, and any server without `TACHI_RAIL=1`) nothing here is loaded and Hedera works as before.

| | |
| --- | --- |
| Network | Tachi Signet, EVM chain id `1413695561` (`0x54434849`), RPC `https://rpc-signet.tachibtc.com` |
| `TachiCampaignEscrow` | [`0x6b71a9400da60a58b633641a13db04bfddf74cff`](https://signet.tachibtcscan.com/evm/contract/0x6b71a9400da60a58b633641a13db04bfddf74cff) ([deploy tx](https://signet.tachibtcscan.com/tx/a30054bb209312cd7cf6089de22d7dfaa4400b56878e579b774b7dec7df3b150)) |
| `TestUSDC` (tUSDC, 6 decimals) | [`0xdf05702d13e06a0f6e78b40de297c05707c73d56`](https://signet.tachibtcscan.com/evm/contract/0xdf05702d13e06a0f6e78b40de297c05707c73d56) ([deploy tx](https://signet.tachibtcscan.com/tx/0bf4acb52b088efad7d5d9934958e492e1163e9f20573bf422b1a406527d7731)) |
| Agent (deployer, only key that may charge / pay / slash) | EVM `0x2bf7d4c59e2a96697e97082877ca13733a74cf2b`, Tachi account [`e294dba5…`](https://signet.tachibtcscan.com/address/e294dba51b24721d4c36e62b6becbd5ec1b36dc034736a0930668326c4f71afd) |
| Fee treasury | `0x4661f87f20dd65cc20006e0c43d0ec60049a6414` |
| Record | [`contracts/deployments/tachi-signet.json`](../contracts/deployments/tachi-signet.json), [`spikes/tachi/core-run.json`](../spikes/tachi/core-run.json) |

Code: [`contracts/src/TachiCampaignEscrow.sol`](../contracts/src/TachiCampaignEscrow.sol),
[`contracts/src/TestUSDC.sol`](../contracts/src/TestUSDC.sol), the adapter [`packages/tachi/`](../packages/tachi/),
[`contracts/scripts/deploy-tachi.mjs`](../contracts/scripts/deploy-tachi.mjs), the agent run
[`apps/agent/scripts/tachi-e2e.mjs`](../apps/agent/scripts/tachi-e2e.mjs) and the wallet scripts in
[`spikes/tachi/`](../spikes/tachi/).

## Tachi as a settlement rail

One API, one agent, one set of books. Each campaign has a `rail`: `hedera` (USDC, the default) or `tachi`
(tUSDC on Tachi Signet). The agent verifies every report the same way and settles on the campaign's rail.

- **What changed:** migration `005_rail.sql` adds `campaigns.rail` and `testers.tachi_address`. The API registers
  a tachi campaign after reading it back from the Tachi escrow (developer, budget, end time), the same checks as on
  Hedera, with a read-only chain object and no key. The worker (`apps/agent/src/rails.mjs`) charges the fee, pays
  and slashes on the campaign's rail. Verdicts and ledger entries of both rails still go to the Hedera HCS topics,
  with `rail` in each message: one public log.
- **Switch:** `TACHI_RAIL=1` on the API and the agent; the agent also needs `TACHI_MNEMONIC` (its key is
  `m/84'/1'/0'/0/0`, the escrow's agent). `GET /api/agent` lists the rails that are on.
- **Testers** set their Tachi EVM address with `PUT /api/testers/:id/tachi-address` (`{ testerKey, tachiAddress }`)
  and stake the bond on Tachi. Starting a session on a tachi campaign without them answers 409 with
  `code: TACHI_ADDRESS_REQUIRED` or `TACHI_BOND_REQUIRED`.
- **CLI** for the wallet steps, signing from `TACHI_MNEMONIC` by role (agent `/0`, tester `/1`, developer `/3`).
  Each command prints what it will do and sends only with `--yes`:

  ```bash
  T="node --env-file=.env packages/tachi/bin/qa-init-tachi.mjs"
  $T address --role developer                       # EVM address, sats, tUSDC, bond
  $T mint --to <developer or tester 0x> --usdc 20 --yes   # agent only: test token
  $T fund --usdc 10 --hours 48 --yes                 # approve + createCampaign, prints the campaign id
  $T stake --yes                                     # tester: approve + stakeBond (0.50)
  $T refund --id <n> --yes                           # after the end time
  ```

  Then register the campaign with `POST /api/campaigns` and `"rail": "tachi"`, the developer's 0x address as
  `developerAccountId` and the printed id as `chainCampaignId`.
- **Limits:** Tachi signs with Bitcoin keys, so no browser wallet: funding and staking go through the CLI.
  tUSDC is minted only by the agent key (a test token). Signet gas is test sats and is not booked as a cost (the
  two HCS messages per verdict are). The rail runs only on the testnet stack.

## Proven on Signet

### Contract flow (2026-12-06, `spikes/tachi/core.mjs --send`, 9/9 end-state checks)

| Step | Result | Gas | Fee | Transaction |
| --- | --- | --- | --- | --- |
| Deploy TestUSDC | success | 404,922 | 405 sats | [0bf4acb5…](https://signet.tachibtcscan.com/tx/0bf4acb52b088efad7d5d9934958e492e1163e9f20573bf422b1a406527d7731) |
| Deploy TachiCampaignEscrow | success | 843,844 | 844 sats | [a30054bb…](https://signet.tachibtcscan.com/tx/a30054bb209312cd7cf6089de22d7dfaa4400b56878e579b774b7dec7df3b150) |
| Mint 20 tUSDC | success | 68,283 | 69 sats | [48fd381c…](https://signet.tachibtcscan.com/tx/48fd381c1a907daeb808f70b6ad2c14b1c1a30c3fdf7094d194e49eac857f41b) |
| Approve budget + bond | success | 46,115 | 47 sats | [920f49bc…](https://signet.tachibtcscan.com/tx/920f49bc53849e5cf791384ae309efcd79a90a38ca503bd9dab9e1989abda449) |
| `createCampaign` 10 tUSDC | success | 151,245 | 152 sats | [6e80911a…](https://signet.tachibtcscan.com/tx/6e80911a6746908af354012b095b3f4149ca181ae221ed6f92c3f808d373e62c) |
| `stakeBond` 0.5 tUSDC | success | 62,367 | 63 sats | [dd77ca8d…](https://signet.tachibtcscan.com/tx/dd77ca8d89580d3bb107888308bf04935d40d4ac64f2bf1f129d48cef2bc8b19) |
| `chargeReportFee` 0.05 | success | 86,570 | 87 sats | [e330906a…](https://signet.tachibtcscan.com/tx/e330906abe574d179c678531c75a6484dfeaeef92aa8154d0adacf6598dfb7ad) |
| `payout` 1 tUSDC (+0.10 fee) | success | 104,153 | 105 sats | [09100d51…](https://signet.tachibtcscan.com/tx/09100d51a1df0a03e30232c7c2d4071f34fcf318674b13bf263d7bb54352c905) |
| `slash` 0.10 of the bond | success | 45,427 | 46 sats | [3f2380fb…](https://signet.tachibtcscan.com/tx/3f2380fb662fc36aee941451ac8281917f5ab6ee2e274289677886b077fa0426) |
| **Rejected:** payout from a non-agent key (simulated) | reverted `NotAgent` | 22,732 | none | not sent |
| **Rejected:** agent overspends the budget (sent) | reverted `InsufficientBudget` | 29,549 | 30 sats | [966048c9…](https://signet.tachibtcscan.com/tx/966048c90f5e800bfc5b36942e18be80429d9fdae994406070a37900d305992a) |
| `refund` the rest after the end time | success | 47,140 | 48 sats | [8735e482…](https://signet.tachibtcscan.com/tx/8735e4827647ad86253f924e3a643c0692d1ef009ba23c97018b63c4a4f9f8e5) |

### The agent loop with the real verifier (`apps/agent/scripts/tachi-e2e.mjs --send`)

Run on 2026-12-06, 8 of 8 checks passed. Full record: `docs/progress/runs/tachi-e2e.json`.

| Step | Result | Transaction |
| --- | --- | --- |
| Developer funds campaign #2 (10 tUSDC) | success | [01f7d640…](https://signet.tachibtcscan.com/tx/01f7d640af96e338ce2da4dee866e7c77f10f645ce7a6271a36994742369dc77) |
| Tester stakes the 0.5 tUSDC bond | success | [7f856749…](https://signet.tachibtcscan.com/tx/7f856749201da5312238fc227dfc5ed196b6abeb7396ded0bda616d086965421) |
| Real bug: report fee, verdict REPRODUCED (medium), payout 2 tUSDC | success | fee [07c693f6…](https://signet.tachibtcscan.com/tx/07c693f6095ee12baa95306dc7942cd52198256418454ad70cbae72f5e7f8d55), payout [116809ea…](https://signet.tachibtcscan.com/tx/116809ead5e3a0ab1fa0830d0efc76210953a764e6aa372aea66b63712f9d58b) |
| Fake report: report fee, verdict NOT_REPRODUCED, slash 0.10 | success | fee [682335f0…](https://signet.tachibtcscan.com/tx/682335f078fa1194764307ad742885d892444bbacb66ed936f6f6fab7c07c77c), slash [59dab6f2…](https://signet.tachibtcscan.com/tx/59dab6f28a58c089d7fe929a68147dc8bd5d1a01647dcf29b4b691942901b96d) |
| **Rejected:** the tester calls `payout` itself, reverted `NotAgent` | reverted | [4df8615b…](https://signet.tachibtcscan.com/tx/4df8615b1ecf02542bf6feee4a47689baa6b6960191fa430745cdbea4a9c79fc) |

### Through the live pipeline, on the Tachi rail (`apps/agent/scripts/tachi-rail-live.mjs`)

Run on 2026-12-06 against the testnet API and agent on the server, 7 of 7 checks passed. The campaign was funded
with the CLI, registered with the API, and two reports were filed through the public API like any tester's.

| Step | Result | Transaction |
| --- | --- | --- |
| Developer funds campaign #3 (6 tUSDC) with `qa-init-tachi fund` | success | [4212f47b…](https://signet.tachibtcscan.com/tx/4212f47b26233a78d4b0b1538b069ed99565a5149ae8c7b2ac56a11d135aefa2) |
| Campaign registered with the API on the `tachi` rail | `c_f3688f080b1a5655` | [campaign page](https://qa-init.lowoniron.dev/campaigns/c_f3688f080b1a5655?net=testnet) |
| Real bug: the agent's worker says REPRODUCED (high), pays 3 tUSDC on Tachi | success | [63613923…](https://signet.tachibtcscan.com/tx/6361392332d6d9de7687fc0b3c5739bc7a773efcf5eb4e4c6d7de4588990e886) |
| The same verdict on the Hedera verdict topic | message 57 | topic `0.0.11741688` |
| Fake report: NOT_REPRODUCED, nothing paid, 0.10 of the Tachi bond slashed | success | verdict topic message 58 |

## What the agent does on its own

In `tachi-e2e.mjs`, after the developer and tester have done their parts, no person is involved:

1. **Reads the tester's recording** (rrweb events of the session) and turns it into replay steps (Claude Sonnet).
2. **Replays them in its own headless browser** on the normal app URL. Private and loopback addresses are refused
   first (`packages/netguard`).
3. **Judges** REPRODUCED / NOT_REPRODUCED / INCONCLUSIVE and the severity from what it saw itself: page text,
   console errors and a screenshot (Claude Haiku). A claim in the report alone does not count. This is the same
   `verifyReport` the Hedera agent runs, unchanged.
4. **Settles on Tachi from its own key:** charges the 0.05 report fee from the campaign, then pays the tester
   the bounty for that severity (1 / 2 / 3 tUSDC, plus the 10% fee to the treasury) or slashes 0.10 of the
   bond. INCONCLUSIVE moves no money.
5. **Commits to its verdict on-chain:** the sha256 of the report and of the verdict record go into the
   `ReportFee`, `Payout` and `Slashed` events. The full record is in the run file, and its hash can be checked
   against the event.
6. **Runs the transactions itself:** it simulates each one (`tachi_evmCall`) and does not send one that would
   revert. It sizes gas from the simulation, picks its own VTXOs to pay the gas in sats, signs (BIP-340), and
   waits for the receipt.

## Where Tachi is used

- **The contracts run on Tachi's EVM** (Cancun rules): the escrow holds every campaign budget and tester bond in
  tUSDC and enforces who may move it.
- **Every money movement is a Tachi EVM transaction:** fund, stake, report fee, payout, slash, refund, plus the
  rejected calls, which are mined as failed receipts.
- **Gas is paid in Bitcoin sats** from VTXOs on Tachi's ledger, at 1 millisat per gas: about 100 sats for a
  payout.
- **Keys are Bitcoin keys.** One BIP84 Signet key (m/84'/1'/0'/0/0) is at the same time the `tb1q` address the
  faucet paid, the vault user key, the owner of the VTXOs and the EVM `msg.sender`.
- **Funding came from Bitcoin:** faucet coins to `tb1q…`, then an L1 deposit into a Taurus vault (5-of-7 Tachi
  quorum plus a solo exit after 1008 blocks), then a `TxDeposit` that mints VTXOs. The developer and tester keys
  then get sats by a Tachi ledger transfer.
- **Explorer:** every transaction and contract links to `signet.tachibtcscan.com`.

## What is mocked or runs offchain

- **The testers are scripted.** Two Playwright sessions on the hosted demo shop
  (`https://shop.35-154-253-246.sslip.io`, a shop with a planted checkout bug) stand in for human testers: one
  real bug report, one fake one. The agent does not know which is which.
- **tUSDC is a test token** the agent's key can mint. It is not real USDC, and the sats are Signet test coins.
- **Verification is offchain:** the browser replay and the Claude calls. Only hashes go on-chain. Claude is
  called directly with the agent's own API key. The Hedera build's paid LLM treasury (x402 on Hedera) is
  switched off for this run.
- **No API server, database or web app** in `tachi-e2e.mjs`: the script plays the API's part, and the verdict
  record is in the run file, its hash in the event. On the rail (above) the API and the HCS topics are used.
- **One person holds all the role keys:** developer, tester and treasury keys come from the same seed as the
  agent key (indexes 3, 1 and 2). In real use those are different people.
- **Not in the e2e script:** duplicate detection, the participation reward and the developer's review of an
  INCONCLUSIVE report. On the rail they run in the shared worker for both rails.
- **The refund is a plain call:** anyone may call `refund(id)` after the end time, and the rest goes back to the
  developer. Hedera's self-scheduled refund (HIP-1215) has no Tachi counterpart.
- **The dry run** (the default) sends nothing. It replays the same transactions on a local anvil copy of the
  escrow.

## Security note

**Key custody**
- One throwaway Signet seed phrase, in the repo-root `.env` as `TACHI_MNEMONIC`. `.env` is git-ignored. The
  scripts never print it, log it or write it anywhere, and a bad phrase is refused without echoing it. It holds
  test coins only.
- The agent key is fixed in the escrow at deploy time (`agent = msg.sender`, immutable). Losing it freezes
  payouts and slashes. Funded budgets can still be refunded after the end time.
- The role keys come from the same seed, for the demo. In real use the agent's key would be its own, held
  where the agent runs, and developers and testers would sign with their own wallets.

**Spending controls**
- *On-chain (the escrow):*
  - only the agent may charge, pay or slash;
  - a payout plus its 10% fee must fit in that campaign's remaining budget;
  - the developer can't be paid from their own campaign;
  - a slash is a fixed 0.10 and needs that much bond;
  - a refund goes only to the campaign's developer, only after the end time, and only once.
  13 in-process tests cover these rules, including every refusal (`contracts/test`). On Signet, refusals were
  shown with a sent `InsufficientBudget` receipt and a `NotAgent` simulation.
- *In the agent's code:*
  - a transaction is not sent if its simulation reverts (the only exception is the one deliberate rejection);
  - gas limit = 1.2 × simulated gas, never above Tachi's 1,000,000 cap, so a transaction costs at most 1,000
    sats;
  - the ledger transfer to the role keys is checked before signing: right payee, right amount, 1 sat fee,
    nothing burned;
  - `--send` stops before anything is signed if the key is not the escrow's agent, if there is no Claude key, or
    if a role is short of sats;
  - Claude spend is capped by `LLM_BUDGET_USD`, as in the Hedera agent.

**Trusted services**
- *Tachi's public RPC* (`rpc-signet.tachibtc.com`): simulation, VTXO lists, nonces, broadcast, receipts. A
  lying RPC could misreport state. The scripts check receipts and balances through the same RPC, with no
  independent light client.
- *Tachi's validator quorum (5-of-7):* runs the VTXO ledger and co-signs vault spends. Each user also has a solo
  exit path after 1008 blocks.
- *Tachi's Bitcoin node proxy:* L1 wallet sync and broadcast for the deposit. `mempool.space/signet`: L1
  confirmation status.
- *Anthropic's API* decides verdicts, so a wrong verdict pays or slashes wrongly. Mitigations: verdicts come
  from the agent's own replay, not from the report text; reporter text is fenced as untrusted; evidence is kept
  in the run file.
- *npm packages:* `@tachibtc/tachi-sdk-ts` 0.3.0 (agent side), `@tachibtc/taurus-wallet-aggregator` 0.4.5 and
  `@tachibtc/taurus-vault-core` 0.4.1 (wallet scripts), pinned.

**Known limitations**
- The agent key can pay any address from any campaign, up to that campaign's budget. A compromised agent key
  drains the open budgets.
- A tester can withdraw the bond before a verdict and dodge the slash (same as the Hedera build, which blocks
  such testers offchain; this script does not).
- Slashed bonds and fees go to a treasury from the same seed as the agent, so the agent has an incentive to
  reject reports. Verdicts and evidence are public, but there is no appeal.
- Each transaction spends all of the sender's VTXOs, so one key sends one transaction at a time. A failed
  transaction is still mined and charged.
- `tachi_evmCall` is rate-limited (about 60 a minute per IP). The shared Bitcoin node runs one `scantxoutset`
  at a time, and wallet sync retries on "Scan already in progress".
- Signet and a test token only. The contracts are not audited.

## Run it

Needs Node 24, pnpm via corepack (`corepack pnpm install` at the repo root), Playwright's Chromium
(`npx playwright install chromium` in `apps/agent`) and, for the dry run's local replay, Foundry's `anvil`.

**1. A throwaway Signet wallet.** Create a new BIP39 seed phrase in a wallet you use only for test coins (any
wallet that does BIP84 on Signet or testnet), and put it in the repo-root `.env` as `TACHI_MNEMONIC=...`.
`cd spikes/tachi && npm i && node --env-file=../../.env status.mjs` prints its `tb1q` address and EVM address.

**2. Test coins.** Ask https://faucet.tachibtc.com/signet for coins to that `tb1q` address. It paid 500,000
sats; about 110,000 is enough. Wait for one confirmation.

**3. Sats on Tachi** (from `spikes/tachi`):
```
node --env-file=../../.env deposit.mjs --sats 100000 --yes   # L1 into a vault, then TxDeposit: VTXOs for the key
node --env-file=../../.env fund-roles.mjs --yes              # 1,500 sats each to the developer and tester keys
```

**4. Contracts.** Use the recorded deployment. `node --env-file=../.env scripts/deploy-tachi.mjs` (in
`contracts/`) checks it on-chain: the code matches this source, plus the agent, treasury and owner. With a new
seed, deploy your own with `--send --redeploy`; the deploying key becomes the agent.

**5. The agent loop** (from the repo root, with `CLAUDE_ANTHROPIC_KEY` in `.env`):
```
node --env-file=.env apps/agent/scripts/tachi-e2e.mjs          # dry run: real verifier, transactions on a local copy
node --env-file=.env apps/agent/scripts/tachi-e2e.mjs --send   # real Signet transactions
```
A run costs about 410 sats (agent), 190 (developer) and 130 (tester) in gas, plus about $0.05–0.10 of Claude
calls, and takes a few minutes. It prints every transaction with its explorer link, and `--send` writes
`docs/progress/runs/tachi-e2e.json`.

## How Tachi works for us

What we needed to know, checked against the installed package code and read-only calls to the public RPC.
Sources: https://docs.tachibtc.com/evm, /tutorial, /vtxo-quickstart, /vault/overview, /vault/vtxo,
/api-reference, /rpc-reference, https://www.npmjs.com/org/tachibtc, the explorer's own route table.

- **Chain:** EVM chain id `0x54434849` ("TCHI"). Daemon 0.39.0, a block about every 5 s. RPC
  `https://rpc-signet.tachibtc.com` is REST, not Ethereum JSON-RPC: `tachi_evmCall`, `tachi_addressVtxos`,
  `tachi_nonce`, `tachi_feeEstimate`, `tachi_txBroadcastSync`, receipts through `TachiClient` in
  `@tachibtc/tachi-sdk-ts`. Every answer carries `X-Tachi-Height`.
- **EVM version:** Cancun. Solidity 0.8.30+ defaults to Prague, which Tachi does not run, so we compile with
  `evmVersion: cancun` (solc 0.8.39, optimizer 200). Code size limits as usual: 24,576 runtime / 49,152 init.
- **One key, four roles:** `deriveUserKey(mnemonic, getNetwork('signet'))` gives m/84'/1'/0'/0/0. The second
  argument must be the network object, not the string `'signet'` (the string gives `m/84'/undefined'/…`).
  `msg.sender = evmAddressFromPubKey(x-only key)` is the Ethereum address of the even-Y point.
  `packages/tachi/signer.mjs` derives the same keys with ethers, and tests pin that.
- **Funding an account:**
  1. faucet → `tb1q`;
  2. `createVault` (quorum from `/tachi_validatorsPower`), then `depositToVault`: an L1 transaction broadcast
     through Tachi's bitcoind proxy;
  3. after 1 confirmation, `buildTachiTxDeposit` → `signTachiTx` → `broadcastTachiTx` →
     `waitForVtxoCommit`.

  A `TxDeposit` names no L1 outpoint and nothing de-duplicates it: sign once, then resend the same bytes. To
  move sats between Tachi keys, use `buildTachiTxLedgerTransfer`: no L1 spend, 1 sat fee, exact change, or
  the excess is burned.
- **An EVM transaction:**
  1. simulate with `tachi_evmCall` (any `from`, no key, no sats needed);
  2. gas limit = gas_used × 1.2, capped at 1,000,000;
  3. inputs = all spendable VTXOs, outputs = change to self, setting aside gasLimit × 1 millisat ÷ 1000 sats;
  4. `buildCallTx` / `buildDeployTx` → `signEVMTx` (BIP-340 Schnorr over `evmSigHash`) → `sendEvmTx` (code 0
     only means "in the mempool") → poll `getEvmReceipt`.

  The receipt has `status`, `gas_used`, `fee_sats`, `refund_sats` (unused gas comes back as a separate VTXO),
  `contract_address` and `logs`, decoded with ethers. The nonce is per account (`tachi_nonce`) and only EVM
  transactions advance it.
- **Gas rules:** 1 millisat per gas (1,000 gas = 1 sat), at most 1,000,000 gas per transaction, deploys
  included. Our escrow deploy used 843,844. A reverted transaction is still mined, charged and uses the nonce.
- **Explorer URL patterns** (from its router): `/tx/<hash>`, `/evm/contract/<address>`, `/evm/address/<address>`,
  `/address/<x-only key or tb1p>`, `/vtxo/<id>`, `/vaults/<id>`.
- **Gotchas:**
  - `tachi_evmCall` gives 429 above about 60 a minute per IP (we back off and retry);
  - `scantxoutset` on the shared node is one at a time (retry on "Scan already in progress");
  - wallet sync only sees confirmed UTXOs;
  - `@tachibtc/tachi-sdk-ts` 0.3.0 has no `getDepositStatus` although the docs list it, so we call
    `/tachi_depositStatus` directly.
