// Moves test coins: Bitcoin Signet P2WPKH wallet -> a new Taurus vault (L1 tx), then registers the same sats
// on the Tachi ledger with a TxDeposit, so the key holds VTXOs to pay EVM gas. The OWNER runs this.
//   node --env-file=../../.env deposit.mjs --sats 100000          # prints the plan, sends nothing
//   node --env-file=../../.env deposit.mjs --sats 100000 --yes    # does it
// Resumable: every step is saved to deposit-state.json (public data only: addresses, txids, the signed
// TxDeposit bytes). Re-running continues where it stopped and re-sends the SAME signed bytes, never a new
// signature (a re-signed TxDeposit would mint a second deposit, see the package docs).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createVault, verifyVaultP2tr, depositToVault, fetchConsensusQuorum, buildTachiTxDeposit, signTachiTx,
  encodeTachiTx, decodeTachiTx, broadcastTachiTx, vtxoIdFromDeposit, waitForVtxoCommit, getAccountNonce,
} from '@tachibtc/taurus-vault-core';
import { loadWallet, getJson, l1Utxos, vtxosOf, RPC, ESPLORA, EXPLORER, L1_EXPLORER } from './wallet.mjs';

const STATE = new URL('./deposit-state.json', import.meta.url);
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const YES = args.includes('--yes');
const SATS = BigInt(opt('sats', '100000'));
const FEE_RATE = Number(opt('fee-rate', '2')); // sat/vB for the L1 funding tx (signet is cheap)
const WAIT_MIN = Number(opt('wait-min', '40')); // how long to wait for the L1 confirmation before stopping
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
const save = () => writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`);

const w = loadWallet();
if (state.pubKey && state.pubKey !== w.pubKey) throw new Error('deposit-state.json belongs to another key; move it away first');

// The vault: rebuilt from the saved quorum on a resume, so the address can never drift.
const quorum = state.nodePubkeys ? { nodePubkeys: state.nodePubkeys, threshold: state.threshold } : await fetchConsensusQuorum({ baseUrl: RPC });
const vault = await createVault({ network: 'signet', userKeyDescriptor: w.descriptor, nodePubkeys: quorum.nodePubkeys, threshold: quorum.threshold });
verifyVaultP2tr(vault.p2tr);
if (state.vaultAddress && state.vaultAddress !== vault.p2tr.address) throw new Error(`vault rebuilt to ${vault.p2tr.address}, saved ${state.vaultAddress}`);
if (vault.userKey.xOnly.toString('hex') !== w.pubKey) throw new Error('vault user key is not the wallet key');

const amount = state.amountSats ? BigInt(state.amountSats) : SATS;
const l1 = await l1Utxos(w.address);
const fee = await getJson(`${RPC}/tachi_feeEstimate`);
const tachiFee = BigInt(Math.max(1, Number(fee.recommended_fee_sat || 1)));

console.log('Plan');
console.log(`  from        ${w.address} (${l1.confirmed} sats confirmed, ${l1.unconfirmed} unconfirmed)`);
console.log(`  to vault    ${vault.p2tr.address} (${quorum.threshold}-of-${quorum.nodePubkeys.length} Tachi quorum + 1008-block solo exit)`);
console.log(`  1. L1 tx    ${amount} sats into the vault at ${FEE_RATE} sat/vB, change back to the wallet${state.l1Txid ? `  [done: ${state.l1Txid}]` : ''}`);
console.log(`  2. wait     for 1 Signet confirmation (about 10 minutes)${state.l1Confirmed ? '  [done]' : ''}`);
console.log(`  3. TxDeposit ${amount - tachiFee} sats onto the Tachi ledger for key ${w.pubKey.slice(0, 16)}… (fee ${tachiFee} sat)${state.depositCommitted ? '  [done]' : ''}`);
console.log(`  then        EVM address ${w.evm} can pay gas from those VTXOs`);

if (!YES) { console.log('\nNothing sent. Add --yes to do it.'); process.exit(0); }

state.pubKey = w.pubKey;
state.vaultAddress = vault.p2tr.address;
state.nodePubkeys = quorum.nodePubkeys.map((k) => (Buffer.isBuffer(k) ? k.toString('hex') : String(k)));
state.threshold = quorum.threshold;
state.amountSats = String(amount);
save();

// 1. L1 funding tx
if (!state.l1Txid) {
  if (BigInt(l1.confirmed) < amount + 2_000n) throw new Error(`need ${amount + 2_000n} confirmed sats in ${w.address}, have ${l1.confirmed} (wait for the faucet payment to confirm)`);
  console.log('\n1. syncing the wallet (scantxoutset, ~20 s) and sending the vault deposit...');
  // Tachi's shared Bitcoin node runs one UTXO scan at a time; another user's scan makes ours fail with
  // "Scan already in progress". Nothing has been sent at this point, so wait and try again.
  for (let attempt = 1; ; attempt++) {
    try { await w.btcWallet.sync(); break; }
    catch (e) {
      if (attempt >= 20 || !/Scan already in progress/i.test(e.message)) throw e;
      console.log(`   the node is busy with someone else's scan, retrying in 15 s (${attempt}/20)...`);
      await new Promise((r) => setTimeout(r, 15_000));
    }
  }
  const dep = await depositToVault({ vault, userWallet: w.btcWallet, rpc: w.rpc, amountSats: amount, feeRateSatVb: FEE_RATE, skipSync: true });
  state.l1Txid = dep.txid;
  state.l1FeeSats = String(dep.feeSats);
  save();
  console.log(`   sent ${dep.txid} (L1 fee ${dep.feeSats} sats)  ${L1_EXPLORER}/tx/${dep.txid}`);
}

// 2. confirmation
if (!state.l1Confirmed) {
  console.log(`\n2. waiting up to ${WAIT_MIN} min for ${state.l1Txid} to confirm...`);
  const until = Date.now() + WAIT_MIN * 60_000;
  for (;;) {
    const st = await getJson(`${ESPLORA}/tx/${state.l1Txid}/status`).catch(() => ({}));
    if (st.confirmed) { state.l1Confirmed = st.block_height; save(); console.log(`   confirmed in block ${st.block_height}`); break; }
    if (Date.now() > until) { console.log('   not confirmed yet. Run the same command again later; it resumes here.'); process.exit(2); }
    await sleep(30_000);
  }
}

// 3. TxDeposit: sign once, keep the bytes, resend the same bytes on any retry.
let signed;
if (state.depositTxHex) {
  signed = decodeTachiTx(Buffer.from(state.depositTxHex, 'hex'));
} else {
  const nonce = await getAccountNonce(Buffer.from(w.pubKey, 'hex'), { baseUrl: RPC });
  const draft = buildTachiTxDeposit({ userXOnly: Buffer.from(w.pubKey, 'hex'), amountSats: amount - tachiFee, nonce, feeSats: tachiFee });
  signed = await signTachiTx(draft, w.taprootSigner);
  state.depositTxHex = encodeTachiTx(signed).toString('hex');
  state.vtxoId = vtxoIdFromDeposit(signed, 0).toString('hex');
  save();
}
if (!state.depositCommitted) {
  console.log(`\n3. broadcasting the TxDeposit (VTXO ${state.vtxoId})...`);
  const res = await broadcastTachiTx(signed, { url: `${RPC}/tachi_txBroadcastSync`, treatDuplicateAsAccepted: true });
  state.depositTxHash = res.tendermintTxHash;
  save();
  console.log(`   accepted by the mempool: ${res.tendermintTxHash}  ${EXPLORER}/tx/${res.tendermintTxHash}`);
  await waitForVtxoCommit(Buffer.from(state.vtxoId, 'hex'), { baseUrl: RPC, overallTimeoutMs: 120_000, pollIntervalMs: 2_000 });
  state.depositCommitted = true;
  save();
  console.log('   committed');
}

const v = await vtxosOf(w.pubKey);
console.log(`\nDone. Key ${w.pubKey.slice(0, 16)}… holds ${v.total} spendable sats in ${v.spendable.length} VTXO(s).`);
console.log(`Account: ${EXPLORER}/address/${w.pubKey}`);
console.log('Next: node --env-file=../../.env core.mjs   (dry run), then core.mjs --send');
