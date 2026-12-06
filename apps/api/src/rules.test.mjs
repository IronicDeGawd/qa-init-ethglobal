import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewRefusal, chainRefusal, neverVerified, REVIEW_ERRORS } from './rules.mjs';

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

test('the review needs the campaign active on-chain', () => {
  assert.equal(chainRefusal({ status: 1, remaining: 5 }), null);
  assert.deepEqual(chainRefusal({ status: 2 }), { status: 409, error: REVIEW_ERRORS.campaignInactive });
  assert.deepEqual(chainRefusal({ status: 0 }), { status: 409, error: REVIEW_ERRORS.campaignInactive });
  assert.equal(chainRefusal(null).status, 503);
});
