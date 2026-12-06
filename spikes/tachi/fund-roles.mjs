// Gives the e2e's developer and tester keys their own sats for gas, from the owner key's VTXOs, with a Tachi
// ledger transfer (buildTachiTxLedgerTransfer: no Bitcoin-layer spend, no PSBT, 1 sat fee). The OWNER runs this
// once before apps/agent/scripts/tachi-e2e.mjs --send. Keys: the seed phrase in TACHI_MNEMONIC, roles as in
// packages/tachi ROLE_INDEX (owner/agent /0, tester /1, developer /3).
//   node --env-file=../../.env fund-roles.mjs              # plan: balances and what it would send
//   node --env-file=../../.env fund-roles.mjs --yes        # tops each role up to --sats (default 1500)
// Safe to re-run: a role already at the target gets nothing.
import {
  buildTachiTxLedgerTransfer, signTachiTx, broadcastTachiTx, summarizeTachiTxValue, getAccountNonce,
} from '@tachibtc/taurus-vault-core';
import { loadWallet, getJson, vtxosOf, RPC, EXPLORER } from './wallet.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const YES = args.includes('--yes');
const TARGET = BigInt(opt('sats', '1500')); // per role; the e2e uses about 300 sats per role (see docs/tachi.md)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const w = loadWallet();
const fee = BigInt(Math.max(1, Number((await getJson(`${RPC}/tachi_feeEstimate`)).recommended_fee_sat || 1)));
const roles = [['developer', w.developer], ['tester', w.tester]];

const owner = await vtxosOf(w.pubKey);
console.log(`owner     ${w.evm}  ${owner.total} spendable sats in ${owner.spendable.length} VTXO(s)  ${EXPLORER}/address/${w.pubKey}`);
const plan = [];
for (const [name, k] of roles) {
  const have = BigInt((await vtxosOf(k.pubKey)).total);
  const send = have >= TARGET ? 0n : TARGET - have;
  plan.push({ name, k, have, send });
  console.log(`${name.padEnd(9)} ${k.evm}  ${k.path}  has ${have} sats -> ${send ? `send ${send} (fee ${fee})` : 'nothing to send'}`);
}
const total = plan.reduce((s, p) => s + (p.send ? p.send + fee : 0n), 0n);
if (!total) { console.log('\nEvery role is funded.'); process.exit(0); }
if (BigInt(owner.total) < total) throw new Error(`owner key has ${owner.total} spendable sats, needs ${total}`);
if (!YES) { console.log(`\nNothing sent. Add --yes to move ${total} sats (transfers + fees).`); process.exit(0); }

for (const p of plan.filter((x) => x.send)) {
  // Each transfer spends ALL the owner's spendable VTXOs with their real ledger amounts; the change comes back
  // exactly, so nothing is burned. The decoded tx is checked against the amounts fetched here before signing.
  const coins = (await vtxosOf(w.pubKey)).spendable;
  const inputTotal = coins.reduce((s, v) => s + BigInt(v.amount), 0n);
  const nonce = await getAccountNonce(Buffer.from(w.pubKey, 'hex'), { baseUrl: RPC });
  const draft = buildTachiTxLedgerTransfer({
    senderXOnly: Buffer.from(w.pubKey, 'hex'),
    inputs: coins.map((v) => ({ vtxoId: Buffer.from(v.id, 'hex'), valueSats: BigInt(v.amount) })),
    to: Buffer.from(p.k.pubKey, 'hex'),
    amountSats: p.send,
    feeSats: fee,
    nonce,
  });
  const sum = summarizeTachiTxValue(draft, inputTotal);
  const paid = sum.payments.map((x) => `${x.owner.toString('hex')}:${x.amount}`).join(',');
  if ((sum.burnedSats ?? 0n) !== 0n || paid !== `${p.k.pubKey}:${p.send}` || sum.feeSats !== fee) {
    throw new Error(`refusing to sign: the transfer would pay ${paid}, fee ${sum.feeSats}, burn ${sum.burnedSats}`);
  }
  const signed = await signTachiTx(draft, w.taprootSigner);
  const res = await broadcastTachiTx(signed, { url: `${RPC}/tachi_txBroadcastSync`, treatDuplicateAsAccepted: true });
  console.log(`\n${p.name}: sent ${p.send} sats  ${EXPLORER}/tx/${res.tendermintTxHash}`);
  const until = Date.now() + 120_000;
  for (;;) {
    const now = BigInt((await vtxosOf(p.k.pubKey)).total);
    if (now >= p.have + p.send) { console.log(`   committed: ${p.name} holds ${now} sats`); break; }
    if (Date.now() > until) throw new Error(`transfer to ${p.name} not committed after 120 s; check the link above, then re-run`);
    await sleep(2_000);
  }
}
console.log('\nDone. Next: node --env-file=.env apps/agent/scripts/tachi-e2e.mjs (from the repo root), then add --send');
