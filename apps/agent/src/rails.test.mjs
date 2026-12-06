import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRails, railObject } from './rails.mjs';

const fakeChain = (tag) => ({
  onchainCampaign: async () => ({ tag }), hasBond: async () => true, chargeReportFee: async () => ({ txId: `${tag}-fee` }),
  payout: async () => ({ txId: `${tag}-pay` }), slash: async () => ({ txId: `${tag}-slash` }), toMicro: (n) => Math.round(n * 1e6),
  txLink: (h) => `${tag}/${h}`, REPORT_FEE_USDC: 0.05, SLASH_USDC: 0.1, FEE_RATE: 0.1, logVerdict: async () => 1,
});

function rails(env) {
  const built = { hedera: 0, tachi: 0 };
  const railFor = makeRails({
    env,
    hedera: async () => { built.hedera++; return fakeChain('hedera'); },
    tachi: async () => { built.tachi++; return fakeChain('tachi'); },
  });
  return { railFor, built };
}

test('campaigns without a rail, or rail hedera, settle on Hedera and never build Tachi', async () => {
  const { railFor, built } = rails({});
  assert.equal((await railFor({ id: 'c1' })).id, 'hedera');
  assert.equal((await railFor({ id: 'c2', rail: 'hedera' })).id, 'hedera');
  assert.deepEqual(built, { hedera: 1, tachi: 0 });
});

test('a tachi campaign is refused when TACHI_RAIL is unset', async () => {
  const { railFor, built } = rails({});
  await assert.rejects(railFor({ id: 'c3', rail: 'tachi' }), /Tachi rail is not enabled/);
  assert.equal(built.tachi, 0);
});

test('with TACHI_RAIL=1 a tachi campaign gets the Tachi chain, built once', async () => {
  const { railFor, built } = rails({ TACHI_RAIL: '1' });
  const a = await railFor({ id: 'c4', rail: 'tachi' });
  const b = await railFor({ id: 'c5', rail: 'tachi' });
  assert.equal(a.id, 'tachi');
  assert.equal(a, b);
  assert.equal(built.tachi, 1);
  assert.equal((await a.payout()).txId, 'tachi-pay');
});

test('a failed Tachi build is retried on the next campaign', async () => {
  let n = 0;
  const railFor = makeRails({ env: { TACHI_RAIL: '1' }, hedera: async () => fakeChain('hedera'),
    tachi: async () => { if (++n === 1) throw new Error('rpc down'); return fakeChain('tachi'); } });
  await assert.rejects(railFor({ rail: 'tachi' }), /rpc down/);
  assert.equal((await railFor({ rail: 'tachi' })).id, 'tachi');
});

test('an unknown rail is refused', async () => {
  const { railFor } = rails({ TACHI_RAIL: '1' });
  await assert.rejects(railFor({ rail: 'solana' }), /unknown rail/);
});

test('rail objects expose only the money functions, never the Tachi journal loggers', () => {
  const r = railObject('tachi', fakeChain('tachi'));
  assert.equal(r.logVerdict, undefined);
  for (const k of ['onchainCampaign', 'hasBond', 'chargeReportFee', 'payout', 'slash', 'toMicro', 'txLink']) assert.equal(typeof r[k], 'function');
  assert.deepEqual([r.REPORT_FEE_USDC, r.SLASH_USDC, r.FEE_RATE], [0.05, 0.1, 0.1]);
});

test('tester address per rail; a Tachi tester without an address throws (booked as a money error)', () => {
  const tester = { evm_address: '0xaaa', tachi_address: null };
  assert.equal(railObject('hedera', fakeChain('h')).testerAddress(tester), '0xaaa');
  assert.throws(() => railObject('tachi', fakeChain('t')).testerAddress(tester), /no Tachi address/);
  assert.equal(railObject('tachi', fakeChain('t')).testerAddress({ ...tester, tachi_address: '0xbbb' }), '0xbbb');
});
