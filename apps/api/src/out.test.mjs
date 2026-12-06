import test from 'node:test';
import assert from 'node:assert/strict';
import { reportOut, testerReportOut, campaignListQuery, TESTER_REPORTS_LIMIT } from './out.mjs';

const row = {
  id: 'r_1', session_id: 's_1', campaign_id: 'c_1', tester_id: 't_1', title: 'Total missing', expected: 'a total', actual: 'nothing',
  verdict: 'REPRODUCED', severity: 'high', reason: 'Seen (budget low: paid 0.863636 of 3 USDC)', evidence: { timeline: ['click #pay'] },
  payout_tx: '0.0.1@1.2', hcs_seq: 7, duplicate_of: null, reviewed_by: 'agent', money_error: null, screenshot: 'iVBOR',
  paid_usdc: '0.863636', fee_usdc: '0.05', campaign_app_url: 'https://shop.example',
};

test('a report returns what was really paid and charged, as numbers', () => {
  const r = reportOut(row);
  assert.equal(r.paidUsdc, 0.863636);
  assert.equal(r.feeChargedUsdc, 0.05);
  assert.equal(r.screenshotUrl, '/api/reports/r_1/screenshot');
  assert.equal(r.duplicateOf, undefined);
});

test('money not yet known stays null; zero stays zero', () => {
  const pending = reportOut({ ...row, verdict: 'PENDING', paid_usdc: null, fee_usdc: undefined });
  assert.equal(pending.paidUsdc, null);
  assert.equal(pending.feeChargedUsdc, null);
  const unpaid = reportOut({ ...row, paid_usdc: '0', fee_usdc: '0' });
  assert.equal(unpaid.paidUsdc, 0);
  assert.equal(unpaid.feeChargedUsdc, 0);
});

test('a tester report is the campaign report shape plus campaignId and the campaign app URL', () => {
  const r = testerReportOut(row);
  assert.deepEqual(r, { ...reportOut(row), campaignId: 'c_1', appUrl: 'https://shop.example' });
  assert.equal(TESTER_REPORTS_LIMIT, 100);
});

test('the campaign list filters by developer account only when one is given', () => {
  assert.deepEqual(campaignListQuery(undefined), { text: 'SELECT * FROM campaigns ORDER BY created_at DESC', params: [] });
  assert.deepEqual(campaignListQuery(''), campaignListQuery(undefined));
  const f = campaignListQuery('0.0.10977610');
  assert.match(f.text, /WHERE developer_account=\$1 /);
  assert.deepEqual(f.params, ['0.0.10977610']);
});
