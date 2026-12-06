# Tachi spike: from a funded Signet wallet to an escrow call

Checks the core path before the full Tachi build: a seed phrase whose tb1q address holds Signet coins
becomes a Tachi key with VTXOs, and that key deploys and drives the qa-init escrow
(`contracts/src/TachiCampaignEscrow.sol`, `contracts/src/TestUSDC.sol`) on Tachi Signet.

```
cd spikes/tachi && npm i
node --env-file=../../.env status.mjs                         # read-only
node --env-file=../../.env deposit.mjs --sats 100000          # prints the plan
node --env-file=../../.env deposit.mjs --sats 100000 --yes    # OWNER: moves test coins
node --env-file=../../.env core.mjs                           # dry run (default)
node --env-file=../../.env core.mjs --send                    # OWNER: real Signet transactions
node --env-file=../../.env fund-roles.mjs                     # plan: sats for the e2e's developer + tester keys
node --env-file=../../.env fund-roles.mjs --yes               # OWNER: two ledger transfers, 1,500 sats each
```

All of them read the seed phrase from `TACHI_MNEMONIC` (repo-root `.env`). Nothing prints or writes it. The role
keys (tester /1, treasury /2, developer /3) come from `packages/tachi/signer.mjs` (`ROLE_INDEX`,
`signerFromMnemonic`, built on ethers' BIP32), and `wallet.mjs` stops if the Tachi wallet package derives any of
them differently.

## The flow, as verified

Sources: the installed package code (`node_modules/@tachibtc/*/dist`, versions below), the docs at
https://docs.tachibtc.com/evm, /tutorial, /vtxo-quickstart, /vault/overview, /vault/vtxo, /api-reference,
/rpc-reference, read-only calls to `https://rpc-signet.tachibtc.com`, and a real Signet account that did
exactly this (L1 tx `d17abd18…` tb1q → vault P2TR 500,000 sats, then Tachi deposit `6ff9abc9…` of 500,000
sats, then EVM deploys and calls).

| Package | Version | Used for |
|---|---|---|
| `@tachibtc/taurus-wallet-aggregator` | 0.4.5 | seed → keys, tb1q wallet, UTXO sync, L1 broadcast |
| `@tachibtc/taurus-vault-core` | 0.4.1 | vault address, L1 deposit into the vault, TxDeposit |
| `@tachibtc/tachi-sdk-ts` | 0.3.0 | EVM deploy / call transactions, receipts (via `packages/tachi`) |

1. **One key does everything.** `deriveUserKey(mnemonic, getNetwork('signet'))` gives `m/84'/1'/0'/0/0`.
   The second argument must be the network object from `getNetwork`, not the string `'signet'`. With the
   string, `network.coinType` is undefined and the path becomes `m/84'/undefined'/0'`, the error seen
   earlier. That key is the tb1q address the faucet paid (`WalletAggregator…addAccount({ addressType: 'p2wpkh' }).receiveAddress`).
   It is also the vault's user key, the owner of the VTXOs, and the EVM account:
   `msg.sender = evmAddressFromPubKey(xOnly)`. `Keystore.fromMnemonic(m, '', net, 'p2wpkh', 0).signerFor(false, 0)`
   signs both TachiTx envelopes (`signSchnorr`) and EVM transactions (BIP-340 over `evmSigHash`).
2. **Vault address** (local, nothing sent): `createVault({ network: 'signet', userKeyDescriptor, nodePubkeys, threshold })`
   with the quorum from `fetchConsensusQuorum({ baseUrl })` (`/tachi_validatorsPower`, 5-of-7 today). This
   gives a tb1p P2TR: a cooperative leaf (user + 5-of-7 nodes) and a solo exit leaf (user after 1008 blocks).
   Checked: for the public BIP39 test phrase it rebuilds the vault address other people funded on Signet.
3. **L1 deposit:** `depositToVault({ vault, userWallet, rpc, amountSats, feeRateSatVb })` picks UTXOs from the tb1q wallet.
   It signs the funding tx and broadcasts it through Tachi's bitcoind proxy (`sendrawtransaction` is allowed
   there; `scantxoutset` serves the wallet sync). It needs confirmed coins: the sync only sees confirmed UTXOs.
4. **Ledger deposit:** after 1 confirmation, `buildTachiTxDeposit({ userXOnly, amountSats, nonce, feeSats })`,
   then `signTachiTx`, `broadcastTachiTx` to `/tachi_txBroadcastSync` and `waitForVtxoCommit(vtxoIdFromDeposit(tx, 0))`.
   That mints one VTXO owned by the x-only key. The envelope is 170 bytes, like every deposit on Signet. It
   names no L1 outpoint, and nothing de-duplicates it: sign once, keep the bytes, resend the same bytes.
   `deposit.mjs` saves them in `deposit-state.json`.
5. **EVM transactions** (`packages/tachi/client.mjs`, the docs' pattern):
   - Simulate with `tachi_evmCall` and set the gas limit to gas_used × 1.2, capped at 1,000,000.
   - Spend all spendable VTXOs as inputs and set aside gasLimit × 1 millisat ÷ 1000 sats. The change and a
     refund VTXO for unused gas come back to the key.
   - Sign with `getEvmNonce`, send with `sendEvmTx` (code 0 = in the mempool), then poll `getEvmReceipt`.
     Status 0 means the call failed but was applied: gas charged, nonce used.
6. `TxVaultOpen` (`registerVault`) is optional: it only makes the vault discoverable. EVM use doesn't need it.
7. **Ledger transfer** (`fund-roles.mjs`, docs /vault/vtxo "Ledger Transfers"): `buildTachiTxLedgerTransfer`
   pays another x-only key from the owner's VTXOs with exact change and a 1 sat fee, no Bitcoin-layer spend.
   The envelope carries no input amounts and the daemon burns any excess, so the script checks
   `summarizeTachiTxValue` (payment, fee, burn 0) against amounts it fetched itself before it signs.

## What each script does

- `status.mjs`, read-only, prints:
  - tb1q address, L1 balance and what Tachi's `/tachi_depositStatus` says about each UTXO;
  - x-only key, EVM address and nonce;
  - registered vaults, plus the vault `deposit.mjs` made or would make;
  - VTXOs, fee estimate, and the tester / treasury addresses from the same seed.
- `deposit.mjs`: the plan without `--yes`; with it, steps 3 and 4 above, resumable. Default 100,000 sats at
  2 sat/vB. It waits up to 40 min for the confirmation (`--wait-min`); run it again to continue.
- `core.mjs`:
  - **Dry run** (default) compiles both contracts and checks the code size limits. It simulates both deploys
    on the public RPC and checks the 1,000,000 gas cap. Then it replays the full flow on a local anvil (Cancun,
    chain id 0x54434849) with the same calldata and the same end-state checks.
  - `--send` runs the flow on Signet as the one key, which is agent, developer and tester at once:
    - deploy TestUSDC, deploy the escrow (agent = this key, treasury = seed index 2);
    - mint 20 tUSDC, approve, fund a 10 tUSDC campaign (120 s), stake a 0.5 bond;
    - charge the 0.05 report fee, pay 1 tUSDC to the tester (seed index 1; +0.10 fee to treasury), slash 0.10 of the key's own bond;
    - **rejected 1:** payout from the tester address is refused in simulation with `NotAgent`;
    - **rejected 2:** the agent's overspend payout is sent for real and mined as a failed receipt with `InsufficientBudget`;
    - refund the leftover 8.85 tUSDC after the end time;
    - 9 end-state checks.

    It writes `core-run.json` with every hash, explorer link, gas used, fee in sats and the final balances.
    The escrow refuses to pay a campaign's own developer, so the paid tester is a second address from the
    seed. It never signs.

## Measured (2026-12-06, no key)

| | Gas used (Tachi Signet `tachi_evmCall`) | Limit sent | Under the 1,000,000 cap by |
|---|---|---|---|
| Deploy TestUSDC | 404,922 | 485,907 | 595,078 |
| Deploy TachiCampaignEscrow | 843,856 | 1,000,000 (capped) | 156,144 |

Both fit without changes. Runtime code: 1,628 and 3,654 bytes (EIP-170 limit 24,576).

Local replay of the whole `--send` flow on anvil: all steps as expected, 9/9 end-state checks pass.
- Calls: mint 68,283 · approve 46,115 · createCampaign 151,245 · stakeBond 62,367 · chargeReportFee 86,570 · payout 103,949 · slash 45,427 · refund 47,140.
- The rejected overspend: 29,345.
- Whole run about 1.89M gas, about 1,890 sats in fees at 1 millisat/gas. The key needs about 3,000 spendable
  sats, because each transaction also sets aside up to 1,000 sats for gas until it is mined.
