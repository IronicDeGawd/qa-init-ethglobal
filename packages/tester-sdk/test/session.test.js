import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStorage } from './memory-storage.js';
import {
  SESSION_KEY, loadSession, saveSession, newSession, clearSession, isExpired, reportsLeft, useReport, formatElapsed,
} from '../src/core/session.js';

const api = { sessionId: 's_1', token: 'tok', expiresAt: '2026-12-06T12:00:00.000Z' };
const ctx = { campaignId: 'c_1', apiUrl: 'https://api.example' };
const before = Date.parse('2026-12-06T11:00:00.000Z');

test('a saved session loads back for the same campaign and API', () => {
  const st = memoryStorage();
  saveSession(st, newSession(api, { ...ctx, now: before }));
  const s = loadSession(st, { ...ctx, now: before + 1000 });
  assert.equal(s.sessionId, 's_1');
  assert.equal(s.token, 'tok');
  assert.equal(s.startedAt, before);
  assert.equal(s.reportsUsed, 0);
});

test('no stored session means no session (normal visitors)', () => {
  assert.equal(loadSession(memoryStorage(), ctx), null);
});

test('a session for another campaign or API is ignored', () => {
  const st = memoryStorage();
  saveSession(st, newSession(api, { ...ctx, now: before }));
  assert.equal(loadSession(st, { ...ctx, campaignId: 'c_2', now: before }), null);
  assert.equal(loadSession(st, { ...ctx, apiUrl: 'https://other', now: before }), null);
});

test('an expired session is removed and not returned', () => {
  const st = memoryStorage();
  saveSession(st, newSession(api, { ...ctx, now: before }));
  assert.equal(loadSession(st, { ...ctx, now: Date.parse(api.expiresAt) }), null);
  assert.equal(st.getItem(SESSION_KEY), null);
});

test('garbage in storage is treated as no session', () => {
  const st = memoryStorage();
  st.setItem(SESSION_KEY, '{not json');
  assert.equal(loadSession(st, ctx), null);
  st.setItem(SESSION_KEY, JSON.stringify({ sessionId: 1 }));
  assert.equal(loadSession(st, ctx), null);
});

test('isExpired treats a bad date as expired', () => {
  assert.equal(isExpired({ expiresAt: 'nope' }), true);
  assert.equal(isExpired({ expiresAt: api.expiresAt }, before), false);
});

test('reports left counts down from 5 and never goes below 0', () => {
  const st = memoryStorage();
  let s = saveSession(st, newSession(api, { ...ctx, now: before }));
  assert.equal(reportsLeft(s), 5);
  s = useReport(st, s);
  assert.equal(reportsLeft(s), 4);
  assert.equal(loadSession(st, { ...ctx, now: before }).reportsUsed, 1);
  s = useReport(st, s, { all: true });
  assert.equal(reportsLeft(s), 0);
  assert.equal(reportsLeft({ reportsUsed: 9 }), 0);
});

test('clearSession forgets the session', () => {
  const st = memoryStorage();
  saveSession(st, newSession(api, { ...ctx, now: before }));
  clearSession(st);
  assert.equal(loadSession(st, { ...ctx, now: before }), null);
});

test('formatElapsed shows mm:ss and adds hours when needed', () => {
  assert.equal(formatElapsed(0), '00:00');
  assert.equal(formatElapsed(252_000), '04:12');
  assert.equal(formatElapsed(3_852_000), '1:04:12');
  assert.equal(formatElapsed(-5), '00:00');
});
