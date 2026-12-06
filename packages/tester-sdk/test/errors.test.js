import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messageFor } from '../src/core/errors.js';

// Messages the API actually sends (apps/api/src/server.mjs).
test('no bond (402) asks the tester to stake it', () => {
  assert.match(messageFor({ status: 402, error: 'stake the 0.50 USDC tester bond in CampaignEscrow before testing' }), /bond is not staked/);
  assert.match(messageFor({ status: 402, error: 'tester bond is empty' }, 'report'), /bond is empty/);
});

test('wrong key, blocked tester, bot checks (403) each get their own sentence', () => {
  assert.match(messageFor({ status: 403, error: 'testerKey missing or wrong for this tester' }), /tester key does not match/);
  assert.equal(messageFor({ status: 403, error: 'tester is blocked: 3 fake reports' }),
    'This tester ID is blocked (3 fake reports). It cannot start sessions or send reports.');
  assert.match(messageFor({ status: 403, error: 'bot check failed' }), /bot check did not pass/);
  assert.match(messageFor({ status: 403, error: 'automation detected' }), /looks automated/);
  assert.match(messageFor({ status: 403 }), /refused/);
});

test('404 tells unknown tester apart from a missing campaign', () => {
  assert.match(messageFor({ status: 404, error: 'unknown tester id' }), /No tester has that ID/);
  assert.match(messageFor({ status: 404, error: 'campaign not found or not active' }), /no active test campaign/);
});

test('410 says the campaign ended or ran out of budget', () => {
  assert.match(messageFor({ status: 410, error: 'campaign has ended' }), /has ended/);
  assert.match(messageFor({ status: 410, error: 'campaign budget is used up' }), /spent its budget/);
});

test('session, rate and size limits', () => {
  assert.match(messageFor({ status: 401, error: 'invalid or expired session' }, 'report'), /ended or expired/);
  assert.match(messageFor({ status: 429, error: 'at most 5 reports per session' }, 'report'), /all 5 reports/);
  assert.match(messageFor({ status: 429, error: 'too many requests, slow down' }), /Wait a minute/);
  assert.match(messageFor({ status: 413 }), /too much data/);
});

test('missing report fields and unreachable API', () => {
  assert.match(messageFor({ status: 400, error: 'title and actual required' }, 'report'), /what broke/);
  assert.match(messageFor({ status: 0 }), /Could not reach qa-init/);
});

test('a refused sign-in pass says the link expired or belongs to another app', () => {
  const invalid = { status: 410, code: 'PASS_INVALID', error: 'this sign-in pass is wrong, expired or already used: start the session again on qa-init' };
  assert.match(messageFor(invalid, 'redeem'), /expired or was already used/);
  assert.match(messageFor({ status: 403, code: 'ORIGIN_MISMATCH', error: 'this sign-in pass belongs to another app' }, 'redeem'), /another app/);
  assert.match(messageFor({ status: 403, error: 'automation detected' }, 'redeem'), /looks automated/);
});

test('anything else names the status without blaming the tester', () => {
  assert.match(messageFor({ status: 500, error: 'boom' }), /error 500/);
});
