// Read-only: what the TACHI_MNEMONIC wallet holds on Bitcoin Signet and on Tachi. Sends nothing.
//   node --env-file=../../.env status.mjs
import { existsSync, readFileSync } from 'node:fs';
import { createVault, fetchConsensusQuorum } from '@tachibtc/taurus-vault-core';
import { loadWallet, getJson, l1Utxos, vtxosOf, RPC, EXPLORER, L1_EXPLORER } from './wallet.mjs';

const STATE = new URL('./deposit-state.json', import.meta.url);
const w = loadWallet();
const line = (k, v) => console.log(`  ${k.padEnd(22)} ${v}`);

console.log('Bitcoin Signet wallet (P2WPKH, pays for the vault deposit)');
line('address', `${w.address}  (${w.path})`);
const l1 = await l1Utxos(w.address);
line('balance', `${l1.confirmed} sats confirmed, ${l1.unconfirmed} sats unconfirmed, ${l1.utxos.length} UTXO(s)`);
for (const u of l1.utxos) {
  const st = await getJson(`${RPC}/tachi_depositStatus?txid=${u.txid}&vout=${u.vout}`).catch((e) => ({ status: `? ${e.message}` }));
  line(`  utxo ${u.txid.slice(0, 10)}…:${u.vout}`, `${u.value} sats, ${u.status?.confirmed ? `confirmed at ${u.status.block_height}` : 'unconfirmed'}, Tachi sees: ${st.status}  ${L1_EXPLORER}/tx/${u.txid}`);
}

console.log('\nTachi key (owns VTXOs, signs EVM transactions)');
line('x-only public key', w.pubKey);
line('EVM address', `${w.evm}  (msg.sender)`);
line('account page', `${EXPLORER}/address/${w.pubKey}`);
const nonce = await getJson(`${RPC}/tachi_nonce?address=${w.pubKey}`).catch(() => ({}));
line('EVM nonce', nonce.nonce ?? '?');

console.log('\nVaults');
const registered = await getJson(`${RPC}/tachi_listVaults?user=${w.compressedHex}`).catch((e) => ({ vaults: [], error: e.message }));
line('registered on Tachi', registered.error ? `? ${registered.error}` : `${registered.total ?? registered.vaults.length} (TxVaultOpen; not needed for EVM use)`);
for (const v of registered.vaults || []) line('  vault', `${v.address} state=${v.state} funding=${v.funding_txid_display}`);
let state = null;
if (existsSync(STATE)) {
  state = JSON.parse(readFileSync(STATE, 'utf8'));
  line('deposit.mjs vault', `${state.vaultAddress}${state.l1Txid ? `  funded by ${state.l1Txid}:0 (${state.amountSats} sats)` : ' (not funded yet)'}`);
  if (state.l1Txid) {
    const st = await getJson(`${RPC}/tachi_depositStatus?txid=${state.l1Txid}&vout=0`).catch((e) => ({ status: `? ${e.message}` }));
    line('  L1 funding', `${st.status}, ${st.confirmations ?? 0} confirmation(s)  ${L1_EXPLORER}/tx/${state.l1Txid}`);
  }
  if (state.vtxoId) line('  deposit VTXO', `${state.vtxoId}${state.depositCommitted ? ' (committed)' : ' (not confirmed yet)'}`);
} else {
  const q = await fetchConsensusQuorum({ baseUrl: RPC });
  const vault = await createVault({ network: 'signet', userKeyDescriptor: w.descriptor, nodePubkeys: q.nodePubkeys, threshold: q.threshold });
  const vb = await l1Utxos(vault.p2tr.address);
  line('next vault (local)', `${vault.p2tr.address}  ${q.threshold}-of-${q.nodePubkeys.length} quorum, ${vb.confirmed + vb.unconfirmed} sats on L1 (deposit.mjs has not run)`);
}

console.log('\nVTXOs on the Tachi ledger (they pay EVM gas)');
const v = await vtxosOf(w.pubKey);
line('spendable', `${v.total} sats in ${v.spendable.length} VTXO(s) (${v.list.length} total incl. locked)`);
for (const x of v.list.slice(0, 10)) line(`  ${x.id.slice(0, 16)}…`, `${x.amount} sats${x.locked ? ' LOCKED' : ''}${x.spent ? ' spent' : ''} height ${x.height}`);

console.log('\nFees');
const fee = await getJson(`${RPC}/tachi_feeEstimate`);
line('TachiTx fee', `min ${fee.min_fee_sat} sat, recommended ${fee.recommended_fee_sat} sat`);
line('EVM gas price', `${fee.min_gas_price} millisat/gas (1,000 gas = 1 sat); max 1,000,000 gas per tx`);
const g = await getJson(`${RPC}/tachi_feeEstimate?type=evm_call&gas=1000000`);
line('worst-case tx', `${g.gas_fee_sat} sats reserved for a 1,000,000-gas transaction (unused part comes back)`);

console.log('\nOther addresses from the same seed (the agent e2e signs as tester and developer; fund-roles.mjs gives them sats)');
for (const [name, k] of [['tester (paid)', w.tester], ['treasury (fees)', w.treasury], ['developer (funds)', w.developer]]) {
  const kv = await vtxosOf(k.pubKey).catch(() => ({ total: '?' }));
  line(name, `${k.evm}  ${k.path}  ${kv.total} sats`);
}

const ready = v.total >= 3_000;
console.log(`\n${ready ? 'READY' : 'NOT READY'}: core.mjs --send needs about 3,000 spendable sats in VTXOs; this key has ${v.total}.`);
if (!ready) console.log(l1.confirmed > 0 ? 'Next: node --env-file=../../.env deposit.mjs --sats 100000   (then add --yes)' : 'Next: wait for the faucet payment to confirm, then run deposit.mjs.');
