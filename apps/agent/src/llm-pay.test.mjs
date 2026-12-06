import { test } from 'node:test';
import assert from 'node:assert/strict';
import { treasuryConfig, payRules, usdPerTinybar, worstPaidUsd, treasuryRefusal, ledgerRows, treasuryCall, paidButUnanswered,
  spendFileName } from './llm-pay.mjs';

const HBAR = '0.0.0';

test('treasuryConfig: off without a URL', () => {
  assert.equal(treasuryConfig({}, 'testnet'), null);
  assert.equal(treasuryConfig({ LLM_TREASURY_URL: '' }, 'testnet'), null);
});

test('treasuryConfig: needs the treasury account id when the URL is set', () => {
  assert.throws(() => treasuryConfig({ LLM_TREASURY_URL: 'http://127.0.0.1:18795/v1/infer' }, 'testnet'), /LLM_TREASURY_ACCOUNT_ID/);
  assert.throws(() => treasuryConfig({ LLM_TREASURY_URL: 'http://127.0.0.1:18795/v1/infer', LLM_TREASURY_ACCOUNT_ID: '0xabc' }, 'testnet'), /LLM_TREASURY_ACCOUNT_ID/);
});

test('treasuryConfig: defaults, network USDC, overrides, bad caps', () => {
  const base = { LLM_TREASURY_URL: 'http://127.0.0.1:18795/v1/infer', LLM_TREASURY_ACCOUNT_ID: '0.0.5005' };
  assert.deepEqual(treasuryConfig(base, 'testnet'),
    { url: base.LLM_TREASURY_URL, payTo: '0.0.5005', maxUsdc: 0.06, maxHbar: 3, usdc: '0.0.429274' });
  assert.equal(treasuryConfig(base, 'mainnet').usdc, '0.0.456858');
  const c = treasuryConfig({ ...base, LLM_TREASURY_MAX_USDC: '0.1', LLM_TREASURY_MAX_HBAR: '2', LLM_TREASURY_USDC_TOKEN: '0.0.777' }, 'testnet');
  assert.deepEqual([c.maxUsdc, c.maxHbar, c.usdc], [0.1, 2, '0.0.777']);
  assert.throws(() => treasuryConfig({ ...base, LLM_TREASURY_MAX_HBAR: '-1' }, 'testnet'), /positive/);
  assert.throws(() => treasuryConfig({ ...base, LLM_TREASURY_MAX_USDC: 'abc' }, 'testnet'), /positive/);
});

test('payRules: HBAR always, USDC only with enough balance, payee pinned to the treasury', () => {
  const cfg = { payTo: '0.0.5005', maxUsdc: 0.06, maxHbar: 1, usdc: '0.0.429274' };
  assert.deepEqual(payRules({ ...cfg, usdcBalance: 0 }),
    { caps: { [HBAR]: 100_000_000 }, prefer: ['0.0.429274', HBAR], payTo: ['0.0.5005'] });
  assert.deepEqual(payRules({ ...cfg, usdcBalance: 60_000 }).caps, { [HBAR]: 100_000_000, '0.0.429274': 60_000 });
  assert.deepEqual(payRules({ ...cfg, usdcBalance: 59_999 }).caps, { [HBAR]: 100_000_000 });
});

test('usdPerTinybar: from the mirror rate, refuses an unusable rate', () => {
  // 12 cents per HBAR
  assert.ok(Math.abs(usdPerTinybar({ cent_equivalent: 360000, hbar_equivalent: 30000 }) - 0.12 / 1e8) < 1e-20);
  assert.throws(() => usdPerTinybar({ cent_equivalent: 0, hbar_equivalent: 30000 }), /rate/);
  assert.throws(() => usdPerTinybar(undefined), /rate/);
});

test('worstPaidUsd: the larger of the caps in USD', () => {
  const perTinybar = 0.12 / 1e8;
  assert.ok(Math.abs(worstPaidUsd({ [HBAR]: 100_000_000 }, perTinybar) - 0.12) < 1e-12);
  assert.ok(Math.abs(worstPaidUsd({ [HBAR]: 10_000_000, '0.0.429274': 60_000 }, perTinybar) - 0.06) < 1e-12);
  assert.equal(worstPaidUsd({}, perTinybar), 0);
});

test('treasuryRefusal: before and after the payment step', () => {
  assert.match(treasuryRefusal(503, { error: 'The treasury is switched off.', code: 'disabled' }, null), /before asking for payment \(HTTP 503 \[disabled\]\): The treasury is switched off/);
  assert.match(treasuryRefusal(403, { error: 'Payer not allowed.', code: 'payer_not_allowed' }, { settled: false }), /did not settle.*nothing was charged: Payer not allowed/);
  assert.match(treasuryRefusal(502, null, { settled: false }), /HTTP 502\), so nothing was charged$/);
});

const paid = (txId, costUsd, model = 'claude-haiku-5-5') => ({ txId, costUsd, model, payTo: '0.0.5005', amount: '8000000', asset: HBAR });

test('ledgerRows: direct calls are one summed row with the plain note (as before)', () => {
  assert.deepEqual(ledgerRows([{ costUsd: 0.02 }, { costUsd: 0.005 }], 'Sonnet plan + Haiku judge'),
    [{ amountUsd: -0.025, txId: null, note: 'Sonnet plan + Haiku judge' }]);
});

test('ledgerRows: nothing to book, unless a zero row is wanted', () => {
  assert.deepEqual(ledgerRows([], 'session review s1'), []);
  assert.deepEqual(ledgerRows([], 'plan', { keepZero: true }), [{ amountUsd: -0, txId: null, note: 'plan' }]);
  assert.deepEqual(ledgerRows([paid('0.0.1@1.2', 0.01)], 'plan', { keepZero: true }).length, 1);
});

test('ledgerRows: one row per treasury payment, with the tx id and an x402 note', () => {
  const rows = ledgerRows([paid('0.0.1@1.2', 0.05, 'claude-sonnet-5-5'), paid('0.0.1@3.4', 0.01)], 'Sonnet plan + Haiku judge');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { amountUsd: -0.05, txId: '0.0.1@1.2',
    note: 'Sonnet plan + Haiku judge: claude-sonnet-5-5 call paid to the LLM treasury 0.0.5005 over x402 (8000000 of 0.0.0)' });
  assert.equal(rows[1].txId, '0.0.1@3.4');
});

test('ledgerRows: paidOnly drops direct calls (a job that failed part-way)', () => {
  const calls = [{ costUsd: 0.02 }, paid('0.0.1@1.2', 0.05)];
  assert.deepEqual(ledgerRows(calls, 'n', { paidOnly: true }).map((r) => r.txId), ['0.0.1@1.2']);
  assert.deepEqual(ledgerRows(calls, 'n').map((r) => r.txId), [null, '0.0.1@1.2']);
});

const payment = { txId: '0.0.1@9.9', seller: '0.0.5005', requirement: { asset: '0.0.456858', amount: '15000' } };

test('treasuryCall: the paid call in the shape ledgerRows books', () => {
  const c = treasuryCall({ payment, costUsd: 0.015, model: 'claude-sonnet-5-5' });
  assert.deepEqual(c, { model: 'claude-sonnet-5-5', costUsd: 0.015, paidUsd: 0.015, txId: '0.0.1@9.9', asset: '0.0.456858', amount: '15000', payTo: '0.0.5005' });
  assert.equal(ledgerRows([c], 'n', { paidOnly: true })[0].txId, '0.0.1@9.9');
});

test('paidButUnanswered: carries the paid call so a failed job still books it', () => {
  const c = treasuryCall({ payment, costUsd: 0.015, model: 'm' });
  const e = paidButUnanswered(502, c);
  assert.match(e.message, /paid \(0\.0\.1@9\.9\) but sent no answer \(HTTP 502\)/);
  assert.equal(e.paidCall, c);
  const rows = ledgerRows([e.paidCall], 'Sonnet plan + Haiku judge (job failed)', { paidOnly: true });
  assert.deepEqual(rows.map((r) => [r.amountUsd, r.txId]), [[-0.015, '0.0.1@9.9']]);
});

test('spendFileName: one file per network, unknown values count as testnet', () => {
  assert.equal(spendFileName('mainnet'), 'llm-spend-mainnet.json');
  assert.equal(spendFileName('testnet'), 'llm-spend-testnet.json');
  assert.equal(spendFileName('previewnet'), 'llm-spend-testnet.json');
  assert.equal(spendFileName(undefined), 'llm-spend-testnet.json');
});
