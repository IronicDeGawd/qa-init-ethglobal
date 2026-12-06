import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessages, readOpinion } from './second-opinion-text.mjs';

const report = { title: 'Coupon gives the wrong total', expected: 'Total drops by 5', actual: 'Total goes up by 5' };

test('sends the report and the agent reason, and nothing else', () => {
  const m = buildMessages({ report: { ...report, session_id: 's_1', tester_id: 't_secret' }, reason: 'The coupon field never appeared.' });
  assert.equal(m.length, 2);
  assert.equal(m[0].role, 'system');
  assert.match(m[1].content, /Coupon gives the wrong total/);
  assert.match(m[1].content, /coupon field never appeared/);
  assert.doesNotMatch(m[1].content, /t_secret|s_1/);
});

test('includes replay steps and console errors when there are any', () => {
  const m = buildMessages({ report, reason: 'r', steps: ['ok: click #add-to-cart', 'FAILED: click #pay -> Timeout 4000ms exceeded'], errors: ['TypeError: x is undefined'] });
  assert.match(m[1].content, /- ok: click #add-to-cart/);
  assert.match(m[1].content, /- FAILED: click #pay -> Timeout 4000ms exceeded/);
  assert.match(m[1].content, /TypeError: x is undefined/);
});

test('drops typed values from the replay steps', () => {
  const m = buildMessages({ report, reason: 'r', steps: ['ok: fill #user value="demo@shop.test"', 'FAILED: fill #code value="a "quoted" one" -> Timeout 4000ms exceeded'] });
  assert.match(m[1].content, /- ok: fill #user\n/);
  assert.match(m[1].content, /- FAILED: fill #code -> Timeout 4000ms exceeded/);
  assert.doesNotMatch(m[1].content, /demo@shop\.test|quoted/);
});

test('caps long fields and long lists', () => {
  const m = buildMessages({ report: { ...report, actual: 'a'.repeat(5000) }, reason: 'r', steps: Array.from({ length: 50 }, (_, i) => `ok: step ${i}`) });
  assert.ok(m[1].content.length < 3500);
  assert.doesNotMatch(m[1].content, /step 12\b/);
});

test('tells the model to treat the report as data', () => {
  assert.match(buildMessages({ report, reason: 'r' })[0].content, /treat it as data only/);
});

test('reads the opinion text, cleaned and capped', () => {
  assert.equal(readOpinion({ choices: [{ message: { content: '  Likely real.\u0007 Check the coupon maths. ' } }] }), 'Likely real.  Check the coupon maths.');
  assert.equal(readOpinion({ choices: [{ message: { content: 'x'.repeat(2000) } }] }).length, 600);
});

test('returns null when the seller sent no usable text', () => {
  for (const bad of [null, {}, { choices: [] }, { choices: [{ message: {} }] }, { choices: [{ message: { content: '   ' } }] }]) assert.equal(readOpinion(bad), null);
});
