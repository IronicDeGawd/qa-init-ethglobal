import test from 'node:test';
import assert from 'node:assert/strict';
import {
  txLink, contractLink, evmAddressLink, vtxoLink, accountLink, toMicro, fromMicro, payoutCostMicro, b32,
  gasLimitFor, gasReserveSats, spendable, planOutputs, escrowIface, tokenIface, decodeRevert, decodeLogs, CHAIN_ID, MAX_GAS,
} from '../index.mjs';

test('explorer links follow signet.tachibtcscan.com routes', () => {
  assert.equal(txLink('0xABCDEF'), 'https://signet.tachibtcscan.com/tx/abcdef');
  assert.equal(txLink('abc123'), 'https://signet.tachibtcscan.com/tx/abc123');
  assert.equal(contractLink('0xAbC0000000000000000000000000000000000001'), 'https://signet.tachibtcscan.com/evm/contract/0xabc0000000000000000000000000000000000001');
  assert.equal(evmAddressLink('0xAB'), 'https://signet.tachibtcscan.com/evm/address/0xab');
  assert.equal(vtxoLink('0xFF'), 'https://signet.tachibtcscan.com/vtxo/ff');
  assert.equal(accountLink('tb1pxyz'), 'https://signet.tachibtcscan.com/address/tb1pxyz');
});

test('chain constants match the Tachi docs', () => {
  assert.equal(CHAIN_ID, 0x54434849n);
  assert.equal(MAX_GAS, 1_000_000n);
});

test('USDC amounts convert to 6-decimal micro units', () => {
  assert.equal(toMicro(1), 1_000_000);
  assert.equal(toMicro('0.05'), 50_000);
  assert.equal(toMicro(0.1), 100_000);
  assert.equal(toMicro(2.000001), 2_000_001);
  assert.equal(fromMicro(1_500_000), 1.5);
  assert.throws(() => toMicro(-1), /bad USDC/);
  assert.throws(() => toMicro('abc'), /bad USDC/);
});

test('payout cost adds the 10% fee the contract rounds down', () => {
  assert.equal(payoutCostMicro(1), 1_100_000);
  assert.equal(payoutCostMicro(0.000009), 9); // fee rounds to 0
  assert.equal(payoutCostMicro(0.00001), 11);
});

test('b32 turns a sha256 hex into a bytes32 like chain.mjs', () => {
  const h = 'a'.repeat(64);
  assert.equal(b32(h), `0x${h}`);
  assert.equal(b32('0x1'), `0x${'0'.repeat(63)}1`);
  assert.equal(b32('f'.repeat(70)), `0x${'f'.repeat(64)}`);
  assert.throws(() => b32('zz'), /hex/);
});

test('gas limit: 20% headroom, a floor, capped at 1M, refuses what cannot fit', () => {
  assert.equal(gasLimitFor(100_000), 120_000n);
  assert.equal(gasLimitFor(45_187), 54_225n);
  assert.equal(gasLimitFor(1_000), 30_000n);
  assert.equal(gasLimitFor(900_000), 1_000_000n);
  assert.throws(() => gasLimitFor(1_000_001), /at most 1000000/);
  assert.throws(() => gasLimitFor(0), /bad gas_used/);
});

test('gas reserve is gasLimit x gasPrice / 1000 sats, rounded up', () => {
  assert.equal(gasReserveSats(1_000n, 1n), 1n);
  assert.equal(gasReserveSats(1_001n, 1n), 2n);
  assert.equal(gasReserveSats(168_551n, 1n), 169n);
  assert.equal(gasReserveSats(1_000n, 5n), 5n);
});

test('spendable skips spent and vault-locked VTXOs', () => {
  const s = spendable([
    { id: 'a', amount: 1000, spent: false, locked: false },
    { id: 'b', amount: '500', spent: true, locked: false },
    { id: 'c', amount: 700, spent: false, locked: true },
    { id: 'd', amount: '25', spent: false },
  ]);
  assert.deepEqual(s.ids, ['a', 'd']);
  assert.equal(s.total, 1025n);
  assert.equal(s.count, 2);
});

test('outputs: payments first, change back to the sender, refuse to overspend', () => {
  const me = 'aa'.repeat(32); const dev = 'bb'.repeat(32);
  assert.deepEqual(planOutputs({ total: 1000n, reserve: 200n, pubKey: me }), [{ owner: me, amount: 800n }]);
  assert.deepEqual(planOutputs({ total: 1000n, reserve: 200n, pubKey: me, pay: [{ owner: dev, amount: 300 }] }),
    [{ owner: dev, amount: 300n }, { owner: me, amount: 500n }]);
  assert.deepEqual(planOutputs({ total: 200n, reserve: 200n, pubKey: me }), []); // no zero-value change output
  assert.throws(() => planOutputs({ total: 100n, reserve: 200n, pubKey: me }), /not enough sats/);
});

test('reverts decode to the contract error name', () => {
  assert.equal(decodeRevert(escrowIface.encodeErrorResult('NotAgent', [])), 'NotAgent');
  assert.equal(decodeRevert(escrowIface.encodeErrorResult('InsufficientBudget', [])), 'InsufficientBudget');
  assert.equal(decodeRevert(tokenIface.encodeErrorResult('InsufficientAllowance', [])), 'InsufficientAllowance');
  assert.equal(decodeRevert('0x'), 'reverted (no reason)');
  assert.equal(decodeRevert('0xdeadbeef'), 'reverted (0xdeadbeef)');
});

test('receipt logs decode to escrow and token events', () => {
  const escrow = '0x00000000000000000000000000000000000000e5';
  const tester = '0x00000000000000000000000000000000000000a1';
  const p = escrowIface.encodeEventLog('Payout', [3n, tester, 1_000_000n, 100_000n, `0x${'ab'.repeat(32)}`]);
  const t = tokenIface.encodeEventLog('Transfer', [escrow, tester, 1_000_000n]);
  const ev = decodeLogs([{ address: escrow, ...p }, { address: escrow, ...t }, { address: escrow, topics: ['0x01'], data: '0x' }]);
  assert.equal(ev.length, 2);
  assert.equal(ev[0].event, 'Payout');
  assert.equal(ev[0].args.amount, 1_000_000n);
  assert.equal(ev[0].args.tester.toLowerCase(), tester);
  assert.equal(ev[1].event, 'Transfer');
});
