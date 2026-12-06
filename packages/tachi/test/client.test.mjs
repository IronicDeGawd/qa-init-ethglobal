// The send flow and the agent adapter against a fake Tachi node: no network, no keys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evmTxHex } from '@tachibtc/tachi-sdk-ts';
import { makeTachi } from '../client.mjs';
import { createTachiChain } from '../chain.mjs';
import { escrowIface, toMicro } from '../index.mjs';

const ME = { label: 'agent', pubKey: 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9', evm: '0x00000000000000000000000000000000000000a9', sign: () => new Uint8Array(64).fill(1) };
const DEV = 'dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659';
const ESCROW = '0x00000000000000000000000000000000000000e5';
const TOKEN = '0x00000000000000000000000000000000000000c0';

function fakeNode({ sim = { status: 1, gas_used: 50_000, return_data: '0x' }, vtxos, checkCode = 0, receipt = {} } = {}) {
  const sent = []; const calls = [];
  return {
    sent, calls,
    evmCall: async (req) => { calls.push(req); return typeof sim === 'function' ? sim(req) : sim; },
    getAddressVtxos: async () => ({ vtxos: vtxos ?? [{ id: '11'.repeat(32), amount: 5000, spent: false, locked: false }, { id: '22'.repeat(32), amount: 300, spent: true }] }),
    getEvmNonce: async () => 7n,
    sendEvmTx: async (tx) => { sent.push(tx); return { result: { code: checkCode, log: checkCode ? 'insufficient funds' : '' } }; },
    getEvmReceipt: async () => ({ status: 1, gas_used: 41_000, fee_sats: 41, refund_sats: 19, logs: [], height: 99, ...receipt }),
  };
}

test('send: simulates, sizes gas, spends unspent VTXOs, returns change, signs and waits for the receipt', async () => {
  const node = fakeNode();
  const tachi = makeTachi({ client: node });
  const r = await tachi.send(ME, { to: ESCROW, data: '0x1234' }, { what: 'payout' });
  assert.equal(r.status, 'SUCCESS');
  assert.match(r.link, /^https:\/\/signet\.tachibtcscan\.com\/tx\/[0-9a-f]{64}$/);
  assert.equal(node.calls[0].from, ME.evm);
  const tx = node.sent[0];
  assert.equal(tx.type, 9); // TX_CALL
  assert.equal(tx.gasLimit, 60_000n);
  assert.equal(tx.nonce, 7n);
  assert.equal(tx.inputs.length, 1); // the spent VTXO is not used
  assert.equal(tx.outputs.length, 1);
  assert.equal(tx.outputs[0].amount, 5000n - 60n); // 60,000 gas x 1 msat = 60 sats reserved
  assert.equal(tx.signature.length, 64);
  assert.match(evmTxHex(tx), /^[0-9a-f]+$/); // encodes in the daemon's wire format
});

test('send: can pay sats to another Tachi key in the same transaction', async () => {
  const node = fakeNode();
  await makeTachi({ client: node }).send(ME, { to: TOKEN, data: '0x' }, { pay: [{ owner: DEV, amount: 1500 }] });
  const outs = node.sent[0].outputs.map((o) => [Buffer.from(o.owner).toString('hex'), o.amount]);
  assert.deepEqual(outs, [[DEV, 1500n], [ME.pubKey, 5000n - 1500n - 60n]]);
});

test('send: a deploy uses TX_DEPLOY and simulates without "to"', async () => {
  const node = fakeNode({ sim: { status: 1, gas_used: 600_000, return_data: '0x' }, receipt: { contract_address: ESCROW } });
  const r = await makeTachi({ client: node }).send(ME, { initCode: '0x6080' }, { what: 'deploy' });
  assert.equal(node.sent[0].type, 8);
  assert.equal(node.calls[0].to, undefined);
  assert.equal(node.sent[0].gasLimit, 720_000n);
  assert.equal(r.contractAddress, ESCROW);
});

test('send: refuses to broadcast a call the simulation says reverts', async () => {
  const node = fakeNode({ sim: { status: 0, gas_used: 23_000, return_data: escrowIface.encodeErrorResult('NotAgent', []) } });
  await assert.rejects(makeTachi({ client: node }).send(ME, { to: ESCROW, data: '0x' }, { what: 'payout' }), /payout would revert: NotAgent/);
  assert.equal(node.sent.length, 0);
});

test('send: expectRevert broadcasts on purpose and reports the on-chain revert', async () => {
  const notAgent = escrowIface.encodeErrorResult('NotAgent', []);
  const node = fakeNode({ sim: { status: 0, gas_used: 23_500, return_data: notAgent }, receipt: { status: 0, return_data: notAgent, error: 'execution reverted' } });
  const r = await makeTachi({ client: node }).send(ME, { to: ESCROW, data: '0x' }, { expectRevert: true });
  assert.equal(r.status, 'REVERTED');
  assert.equal(r.revert, 'NotAgent');
  assert.equal(node.sent[0].gasLimit, 30_000n);
  const ok = fakeNode();
  await assert.rejects(makeTachi({ client: ok }).send(ME, { to: ESCROW, data: '0x' }, { expectRevert: true }), /expected to revert/);
});

test('send: a CheckTx rejection is an error, and not enough sats is caught before signing', async () => {
  await assert.rejects(makeTachi({ client: fakeNode({ checkCode: 5 }) }).send(ME, { to: ESCROW, data: '0x' }, { what: 'slash' }), /slash rejected by the node: insufficient funds/);
  const poor = fakeNode({ vtxos: [{ id: '33'.repeat(32), amount: 10, spent: false, locked: false }] });
  await assert.rejects(makeTachi({ client: poor }).send(ME, { to: ESCROW, data: '0x' }), /not enough sats/);
  assert.equal(poor.sent.length, 0);
});

test('send: transactions from one key run one at a time', async () => {
  let inFlight = 0; let maxInFlight = 0;
  const node = fakeNode();
  const orig = node.getEvmReceipt;
  node.getEvmReceipt = async (h) => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); await new Promise((r) => setTimeout(r, 20)); inFlight--; return orig(h); };
  const tachi = makeTachi({ client: node });
  await Promise.all([1, 2, 3].map(() => tachi.send(ME, { to: ESCROW, data: '0x' })));
  assert.equal(maxInFlight, 1);
  assert.equal(node.sent.length, 3);
});

test('read: returns data, throws with the revert name', async () => {
  const tachi = makeTachi({ client: fakeNode({ sim: { status: 1, return_data: '0x01' } }) });
  assert.equal(await tachi.read(ESCROW, '0x'), '0x01');
  const bad = makeTachi({ client: fakeNode({ sim: { status: 0, return_data: escrowIface.encodeErrorResult('BadCampaign', []) } }) });
  await assert.rejects(bad.read(ESCROW, '0x'), /BadCampaign/);
});

// ------------------------------------------------------------------------- adapter
function fakeTachi() {
  const sends = [];
  return {
    sends,
    read: async (to, data) => {
      const fn = escrowIface.parseTransaction({ data }).name;
      if (fn === 'campaigns') return escrowIface.encodeFunctionResult('campaigns', [DEV.slice(0, 40).padStart(42, '0x'), 9_000_000n, 1_000_000n, 150_000n, 1_800_000_000n, 1]);
      if (fn === 'bonds') return escrowIface.encodeFunctionResult('bonds', [400_000n]);
      if (fn === 'hasBond') return escrowIface.encodeFunctionResult('hasBond', [true]);
      return escrowIface.encodeFunctionResult('campaignCount', [3n]);
    },
    send: async (signer, call, opts) => {
      sends.push({ signer, call, opts });
      const reverted = opts.expectRevert;
      return { status: reverted ? 'REVERTED' : 'SUCCESS', revert: reverted ? 'NotAgent' : null, txId: 'ab', link: 'x', what: opts.what,
        events: opts.what === 'createCampaign' ? [{ event: 'CampaignCreated', args: { id: 4n } }] : [] };
    },
  };
}

test('adapter: same names as apps/agent/src/chain.mjs, encodes calls like the Hedera adapter', async () => {
  const t = fakeTachi();
  const chain = createTachiChain({ deployment: { escrow: ESCROW, token: TOKEN }, agent: ME, tachi: t });
  const tester = '0x00000000000000000000000000000000000000a1';
  const p = await chain.payout(3, tester, 2, 'cd'.repeat(32));
  assert.equal(p.status, 'SUCCESS');
  const sent = escrowIface.parseTransaction({ data: t.sends[0].call.data });
  assert.equal(sent.name, 'payout');
  assert.deepEqual([...sent.args].map((a) => String(a).toLowerCase()), ['3', tester, String(toMicro(2)), `0x${'cd'.repeat(32)}`]);
  assert.equal(t.sends[0].call.to, ESCROW);
  assert.equal(t.sends[0].signer, ME);
  await chain.chargeReportFee(3, 'ef'.repeat(32));
  await chain.slash(tester, '01'.repeat(32));
  assert.deepEqual(t.sends.map((s) => s.opts.what), ['payout', 'chargeReportFee', 'slash']);
  assert.deepEqual(await chain.onchainCampaign(3), { developer: `0x${DEV.slice(0, 40)}`, remaining: 9_000_000, paidOut: 1_000_000, fees: 150_000, endsAt: 1_800_000_000, status: 1 });
  assert.equal(await chain.bondOf(tester), 400_000);
  assert.equal(await chain.hasBond(tester), true);
  assert.equal(await chain.campaignCount(), 3);
  assert.equal(await chain.logVerdict({ a: 1 }), 1);
  assert.equal(await chain.logLedger({ b: 2 }), 2);
});

test('adapter: createCampaign approves then funds and returns the campaign id; rejected() demands a revert', async () => {
  const t = fakeTachi();
  const chain = createTachiChain({ deployment: { escrow: ESCROW, token: TOKEN }, agent: ME, tachi: t });
  const dev = { ...ME, label: 'developer' };
  const c = await chain.createCampaign(dev, 10_000_000, 3600);
  assert.equal(c.campaignId, 4);
  assert.deepEqual(t.sends.map((s) => [s.opts.what, s.call.to]), [['token.approve', TOKEN], ['createCampaign', ESCROW]]);
  const r = await chain.rejected(dev, 'payout', [4, ME.evm, 1, `0x${'00'.repeat(32)}`]);
  assert.equal(r.revert, 'NotAgent');
});

test('adapter: a reverted agent action throws, FAULT_INJECT works, no agent key is refused', async () => {
  const t = fakeTachi();
  t.send = async () => ({ status: 'REVERTED', revert: 'InsufficientBudget', link: 'L' });
  const chain = createTachiChain({ deployment: { escrow: ESCROW, token: TOKEN }, agent: ME, tachi: t });
  await assert.rejects(chain.payout(1, ME.evm, 1, 'aa'), /payout failed: InsufficientBudget/);
  process.env.FAULT_INJECT = 'slash';
  try { await assert.rejects(chain.slash(ME.evm, 'aa'), /injected fault: slash/); } finally { delete process.env.FAULT_INJECT; }
  const noAgent = createTachiChain({ deployment: { escrow: ESCROW, token: TOKEN }, tachi: fakeTachi() });
  await assert.rejects(noAgent.payout(1, ME.evm, 1, 'aa'), /no agent signer/);
  assert.throws(() => createTachiChain({ deployment: {} }), /escrow and token/);
});
