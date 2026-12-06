import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewRefusal, chainRefusal, neverVerified, REVIEW_ERRORS, reportInputError, eventBatchError, capList, isJsonObject, LIMITS } from './rules.mjs';

const checked = { verdict: 'INCONCLUSIVE', reviewed_by: 'agent', reason: 'The coupon field never appeared.', evidence: { timeline: ['click #add'] } };

test('an unreviewed INCONCLUSIVE report the agent checked can be reviewed', () => {
  assert.equal(reviewRefusal(checked), null);
  assert.equal(reviewRefusal({ ...checked, reviewed_by: null }), null);
});

test('other verdicts and reports the developer already decided are refused', () => {
  for (const verdict of ['PENDING', 'REPRODUCED', 'NOT_REPRODUCED', 'DUPLICATE']) {
    assert.deepEqual(reviewRefusal({ ...checked, verdict }), { status: 409, error: REVIEW_ERRORS.notReviewable });
  }
  assert.deepEqual(reviewRefusal({ ...checked, reviewed_by: 'developer' }), { status: 409, error: REVIEW_ERRORS.notReviewable });
});

test('a report the agent never checked is refused: budget used up, ended, agent failure, restart', () => {
  for (const reason of ['Not verified: campaign budget is used up. No fee charged.', 'Not verified: campaign has ended on-chain. No fee charged.',
    'Not verified: the agent could not finish the check (llm down). No fee charged.', 'Not verified: the agent restarted during the check.']) {
    assert.deepEqual(reviewRefusal({ ...checked, reason }), { status: 409, error: REVIEW_ERRORS.notVerified });
  }
});

test('a report with no evidence is refused even when its reason looks normal', () => {
  assert.deepEqual(reviewRefusal({ ...checked, evidence: null }), { status: 409, error: REVIEW_ERRORS.notVerified });
  assert.equal(neverVerified({ reason: 'Agent could not verify (x).', evidence: undefined }), true);
  assert.equal(neverVerified({ reason: null, evidence: { timeline: [] } }), false);
});

const report = { sessionId: 's_1', title: 'Checkout breaks', expected: 'A total', actual: 'No total', atTimestamp: 1765000000000 };

test('a normal report passes the input bounds', () => {
  assert.equal(reportInputError(report), null);
  assert.equal(reportInputError({ ...report, expected: undefined, atTimestamp: undefined }), null);
  assert.equal(reportInputError({ ...report, title: 't'.repeat(LIMITS.title), actual: 'a'.repeat(LIMITS.text), expected: 'e'.repeat(LIMITS.text) }), null);
});

test('missing, non-text and over-long report fields are refused in plain words', () => {
  assert.equal(reportInputError({ ...report, title: '' }), 'title and actual required');
  assert.equal(reportInputError({ ...report, actual: undefined }), 'title and actual required');
  assert.equal(reportInputError({ ...report, title: { x: 1 } }), 'title, expected and actual must be text');
  assert.equal(reportInputError({ ...report, expected: 5 }), 'title, expected and actual must be text');
  assert.equal(reportInputError({ ...report, title: 't'.repeat(201) }), 'title is too long: at most 200 characters');
  assert.equal(reportInputError({ ...report, expected: 'e'.repeat(2001) }), 'expected is too long: at most 2000 characters');
  assert.equal(reportInputError({ ...report, actual: 'a'.repeat(500_000) }), 'actual is too long: at most 2000 characters');
});

test('atTimestamp must be a whole number of milliseconds', () => {
  for (const atTimestamp of ['abc', 1.5, -1, '1765000000000', {}]) {
    assert.match(reportInputError({ ...report, atTimestamp }), /^atTimestamp must be/);
  }
  assert.equal(reportInputError({ ...report, atTimestamp: null }), null);
});

test('an event batch needs a whole-number seq that fits the column and an events array', () => {
  assert.equal(eventBatchError({ seq: 0, events: [] }), null);
  assert.equal(eventBatchError({ seq: 2_147_483_647, events: [{}] }), null);
  for (const b of [{ seq: 1.5, events: [] }, { seq: -1, events: [] }, { seq: '1', events: [] }, { seq: 2_147_483_648, events: [] }, { seq: 0, events: {} }, { events: [] }]) {
    assert.ok(eventBatchError(b), JSON.stringify(b));
  }
});

test('error lists are capped to 50 items of 500 characters and keep the request shape', () => {
  assert.deepEqual(capList(undefined), []);
  assert.deepEqual(capList('not a list'), []);
  const long = capList(Array.from({ length: 80 }, () => 'x'.repeat(900)));
  assert.equal(long.length, 50);
  assert.ok(long.every((s) => s.length === 500));
  assert.deepEqual(capList([{ url: 'https://a/' + 'p'.repeat(900), status: 503, extra: 'dropped' }])[0].url.length, 500);
  assert.deepEqual(capList([{ url: 'https://a/x', status: '502' }]), [{ url: 'https://a/x', status: 502 }]);
  assert.deepEqual(capList([42, null]), ['42', 'null']);
});

test('only a JSON object counts as a body', () => {
  assert.equal(isJsonObject({}), true);
  for (const b of [null, [], 'x', 3, true]) assert.equal(isJsonObject(b), false);
});

test('the review needs the campaign active on-chain', () => {
  assert.equal(chainRefusal({ status: 1, remaining: 5 }), null);
  assert.deepEqual(chainRefusal({ status: 2 }), { status: 409, error: REVIEW_ERRORS.campaignInactive });
  assert.deepEqual(chainRefusal({ status: 0 }), { status: 409, error: REVIEW_ERRORS.campaignInactive });
  assert.equal(chainRefusal(null).status, 503);
});
