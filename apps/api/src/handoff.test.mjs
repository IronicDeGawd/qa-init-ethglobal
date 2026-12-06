import test from 'node:test';
import assert from 'node:assert/strict';
import { passRefusal, originMatches, PASS_INVALID, PASS_TTL_MS } from './rules.mjs';

const now = Date.parse('2026-12-06T15:00:00.000Z');
const row = { campaign_id: 'c_1', ended_at: null, expires_at: new Date(now + 2 * 3600e3), pass_expires_at: new Date(now + PASS_TTL_MS) };

test('a fresh pass for the right campaign can be redeemed', () => {
  assert.equal(passRefusal(row, { campaignId: 'c_1', now }), null);
  assert.equal(passRefusal({ ...row, pass_expires_at: row.pass_expires_at.toISOString() }, { campaignId: 'c_1', now }), null);
});

test('an unknown, used, expired, ended or other-campaign pass gets 410 PASS_INVALID', () => {
  assert.deepEqual(passRefusal(null, { campaignId: 'c_1', now }), PASS_INVALID);
  assert.deepEqual(passRefusal(row, { campaignId: 'c_2', now }), PASS_INVALID);
  assert.deepEqual(passRefusal(row, { campaignId: undefined, now }), PASS_INVALID);
  assert.deepEqual(passRefusal({ ...row, ended_at: new Date(now - 1) }, { campaignId: 'c_1', now }), PASS_INVALID);
  assert.deepEqual(passRefusal({ ...row, pass_expires_at: new Date(now) }, { campaignId: 'c_1', now }), PASS_INVALID);
  assert.deepEqual(passRefusal({ ...row, pass_expires_at: null }, { campaignId: 'c_1', now }), PASS_INVALID);
  assert.deepEqual(passRefusal({ ...row, expires_at: new Date(now - 1) }, { campaignId: 'c_1', now }), PASS_INVALID);
  assert.equal(PASS_INVALID.status, 410);
  assert.equal(PASS_INVALID.code, 'PASS_INVALID');
});

test('the pass lives 120 s', () => assert.equal(PASS_TTL_MS, 120_000));

test('no Origin header is allowed; otherwise the host must equal the app host, port included', () => {
  assert.equal(originMatches(undefined, 'https://shop.example.com'), true);
  assert.equal(originMatches('', 'https://shop.example.com'), true);
  assert.equal(originMatches('https://shop.example.com', 'https://shop.example.com/store'), true);
  assert.equal(originMatches('http://127.0.0.1:4174', 'http://127.0.0.1:4174'), true);
  assert.equal(originMatches('http://127.0.0.1:4175', 'http://127.0.0.1:4174'), false);
  assert.equal(originMatches('https://evil.example.com', 'https://shop.example.com'), false);
  assert.equal(originMatches('https://shop.example.com.evil.io', 'https://shop.example.com'), false);
  assert.equal(originMatches('null', 'https://shop.example.com'), false);
  assert.equal(originMatches('https://shop.example.com', 'not a url'), false);
});
