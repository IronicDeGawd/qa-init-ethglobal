import test from 'node:test';
import assert from 'node:assert/strict';
import { pickRequirement, amountUsd, HBAR } from './policy.mjs';

const USDC = '0.0.456858';
const rules = { network: 'hedera:mainnet', payer: '0.0.10978013', caps: { [USDC]: 20000, [HBAR]: 50_000_000 }, prefer: [USDC, HBAR] };
const usdc = (over = {}) => ({ scheme: 'exact', network: 'hedera:mainnet', amount: '3000', asset: USDC, payTo: '0.0.10976418',
  maxTimeoutSeconds: 300, extra: { feePayer: '0.0.10571514' }, ...over });
const hbar = (over = {}) => usdc({ asset: HBAR, amount: '5962743', ...over });
const why = (accepts, r = rules) => { const p = pickRequirement(accepts, r); assert.equal(p.ok, false); return p.reasons.join(' | '); };

test('picks the preferred asset among the options that fit', () => {
  const p = pickRequirement([hbar(), usdc()], rules);
  assert.equal(p.ok, true);
  assert.equal(p.requirement.asset, USDC);
  assert.equal(pickRequirement([hbar(), usdc()], { ...rules, prefer: [HBAR] }).requirement.asset, HBAR);
});

test('skips options for another network and takes the one for ours', () => {
  const p = pickRequirement([usdc({ network: 'hedera:testnet', extra: { feePayer: '0.0.7162784' } }), usdc()], rules);
  assert.equal(p.requirement.network, 'hedera:mainnet');
  assert.match(why([usdc({ network: 'hedera:testnet' })]), /different network/);
});

test('refuses an amount over the cap, and an asset without a cap', () => {
  assert.match(why([usdc({ amount: '20001' })]), /over the cap/);
  assert.equal(pickRequirement([usdc({ amount: '20000' })], rules).ok, true);
  assert.match(why([usdc({ asset: '0.0.999' })]), /not on the allowed list/);
});

test('refuses amounts that are not positive whole numbers', () => {
  for (const amount of ['0', '-5', '1.5', '1e3', '', undefined, '0x10']) assert.equal(pickRequirement([usdc({ amount })], rules).ok, false, String(amount));
});

test('refuses a fee payer that is not the trusted facilitator', () => {
  assert.match(why([usdc({ extra: { feePayer: '0.0.666' } })]), /not trusted/);
  assert.match(why([usdc({ extra: {} })]), /missing is not trusted/);
  assert.match(why([usdc({ extra: undefined })]), /not trusted/);
});

test('refuses to pay itself or to let itself be the fee payer', () => {
  assert.match(why([usdc({ payTo: rules.payer })]), /agent itself/);
  assert.match(why([usdc({ extra: { feePayer: rules.payer } })], { ...rules, feePayers: [rules.payer] }), /agent itself/);
});

test('refuses a payee outside the pinned list, and pins nothing by default', () => {
  assert.match(why([usdc()], { ...rules, payTo: ['0.0.123'] }), /not an expected payee/);
  assert.equal(pickRequirement([usdc()], { ...rules, payTo: ['0.0.123', '0.0.10976418'] }).ok, true);
  assert.equal(pickRequirement([usdc()], rules).ok, true);
});

test('refuses other schemes and the contract-executor transfer method', () => {
  assert.match(why([usdc({ scheme: 'upto' })]), /scheme upto/);
  assert.match(why([usdc({ extra: { feePayer: '0.0.10571514', assetTransferMethod: 'transferExecutor' } })]), /transferExecutor/);
  assert.equal(pickRequirement([usdc({ extra: { feePayer: '0.0.10571514', assetTransferMethod: 'cryptoTransfer' } })], rules).ok, true);
});

test('refuses malformed ids and non-list input', () => {
  assert.match(why([usdc({ payTo: '0x1234' })]), /payTo/);
  assert.match(why([usdc({ asset: 'USDC' })]), /asset/);
  assert.match(why(null), /no payment options/);
  assert.match(why([null]), /not an object/);
});

test('values a payment in USD', () => {
  assert.equal(amountUsd(usdc()), 0.003);
  assert.ok(Math.abs(amountUsd(hbar(), 0.05 / 1e8) - 0.00298) < 1e-5);
  assert.throws(() => amountUsd(hbar()), /HBAR price/);
});
