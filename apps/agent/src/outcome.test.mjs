import test from 'node:test';
import assert from 'node:assert/strict';
import { joinErrors, moneyFromLedger, failedVerifyOutcome, chargesReportFee, EMPTY_SESSION_REASON, restartedVerifyOutcome,
  RESTARTED_DECISION_ERROR, RESTARTED_SESSION_REASON } from './outcome.mjs';

test('no report fee when the session had no recorded actions; a fee for every check that ran', () => {
  assert.equal(chargesReportFee({ verdict: 'INCONCLUSIVE', evidence: { timeline: [] } }), false);
  assert.equal(chargesReportFee({ verdict: 'INCONCLUSIVE', evidence: {} }), false);
  assert.equal(chargesReportFee({ verdict: 'INCONCLUSIVE', evidence: { timeline: ['click #pay'], runLog: ['FAILED: click #pay'] } }), true);
  for (const verdict of ['REPRODUCED', 'NOT_REPRODUCED']) assert.equal(chargesReportFee({ verdict, evidence: { timeline: ['click #pay'] } }), true);
  assert.match(EMPTY_SESSION_REASON, /^Not verified: .*No fee charged\.$/);
});

const fee = { kind: 'FEE', amount_usd: '0.05', tx_id: '0.0.1@1.1', note: 'report fee' };
const payout = { kind: 'PAYOUT', amount_usd: '3', tx_id: '0.0.1@2.2', note: 'high bug to 0.0.9' };
const payoutFee = { kind: 'FEE', amount_usd: '0.3', tx_id: '0.0.1@2.2', note: '10% payout fee' };
const llmPaid = { kind: 'LLM_COST', amount_usd: '-0.015', tx_id: '0.0.1@3.3', note: 'Sonnet plan' };
const llmDirect = { kind: 'LLM_COST', amount_usd: '-0.01', tx_id: null, note: 'Sonnet plan + Haiku judge' };

test('joinErrors keeps the earlier error, drops empties and caps the length', () => {
  assert.equal(joinErrors([]), null);
  assert.equal(joinErrors([null, '']), null);
  assert.equal(joinErrors(['publish failed: HCS'], 'report fee: busy'), 'report fee: busy; publish failed: HCS');
  assert.equal(joinErrors(['x'.repeat(900)]).length, 500);
});

test('moneyFromLedger counts only escrow money with a transaction id', () => {
  const m = moneyFromLedger([fee, payout, payoutFee, llmPaid, llmDirect]);
  assert.equal(m.moved.length, 3);
  assert.equal(m.paidUsdc, 3);
  assert.equal(m.feeUsdc, 0.05);
  assert.deepEqual(moneyFromLedger([llmPaid, llmDirect]), { moved: [], paidUsdc: 0, feeUsdc: 0 });
  assert.equal(moneyFromLedger([{ ...fee, tx_id: null }]).moved.length, 0);
});

test('a job that failed before any money moved is closed as not verified, no fee', () => {
  const o = failedVerifyOutcome('injected fault: llm unavailable', [llmDirect, llmPaid]);
  assert.equal(o.moneyMoved, false);
  assert.match(o.reason, /^Not verified: /);
  assert.match(o.reason, /No fee charged/);
  assert.match(o.reason, /injected fault: llm unavailable/);
  assert.equal(o.moneyError, null);
  assert.equal(o.paidUsdc, 0);
  assert.equal(o.feeUsdc, 0);
});

test('a job that failed after the fee and payout went out is never reopened as unpaid', () => {
  const o = failedVerifyOutcome('mirror 503 /network/exchangerate', [fee, payout, payoutFee]);
  assert.equal(o.moneyMoved, true);
  assert.match(o.reason, /^Not verified: /);
  assert.doesNotMatch(o.reason, /No fee charged/);
  assert.match(o.reason, /do not pay this report again/);
  assert.match(o.moneyError, /FEE 0\.0\.1@1\.1/);
  assert.match(o.moneyError, /PAYOUT 0\.0\.1@2\.2/);
  assert.equal(o.paidUsdc, 3);
  assert.equal(o.feeUsdc, 0.05);
});

test('a slash counts as money moved', () => {
  const o = failedVerifyOutcome('db down', [{ kind: 'SLASH', amount_usd: '0.1', tx_id: '0.0.1@4.4', note: 'bond slash' }]);
  assert.equal(o.moneyMoved, true);
  assert.equal(o.paidUsdc, 0);
});

test('a check interrupted by a restart goes to an operator, never back to review or to a re-run', () => {
  const none = restartedVerifyOutcome([llmPaid]);
  assert.match(none.reason, /^Not verified: the agent restarted during the check/);
  assert.match(none.reason, /operator must look/);
  assert.match(none.moneyError, /^agent restarted mid-check/);
  assert.doesNotMatch(none.moneyError, /booked:/);
  assert.equal(none.paidUsdc, 0);
  const paid = restartedVerifyOutcome([fee, payout, payoutFee]);
  assert.match(paid.moneyError, /booked: FEE 0\.0\.1@1\.1, PAYOUT 0\.0\.1@2\.2, FEE 0\.0\.1@2\.2/);
  assert.equal(paid.paidUsdc, 3);
  assert.equal(paid.feeUsdc, 0.05);
  assert.match(RESTARTED_DECISION_ERROR, /operator/);
  assert.match(RESTARTED_SESSION_REASON, /operator/);
});

test('the error text in the reason is capped', () => {
  assert.ok(failedVerifyOutcome('e'.repeat(1000), []).reason.length < 260);
  assert.match(failedVerifyOutcome(undefined, []).reason, /unknown error/);
});
