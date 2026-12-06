import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPass } from '../src/core/pass.js';

test('the pass is read from the fragment and the fragment is left empty', () => {
  assert.deepEqual(readPass('#qa-pass=Ab_9-xY'), { pass: 'Ab_9-xY', hash: '' });
  assert.deepEqual(readPass('qa-pass=Ab_9-xY'), { pass: 'Ab_9-xY', hash: '' });
});

test('other fragment parts survive', () => {
  assert.deepEqual(readPass('#tab=2&qa-pass=abc'), { pass: 'abc', hash: '#tab=2' });
});

test('no fragment, another fragment, or an empty pass gives no pass', () => {
  assert.deepEqual(readPass(''), { pass: null, hash: '' });
  assert.deepEqual(readPass(undefined), { pass: null, hash: '' });
  assert.deepEqual(readPass('#'), { pass: null, hash: '' });
  assert.deepEqual(readPass('#section-2'), { pass: null, hash: '#section-2' });
  assert.deepEqual(readPass('#qa-pass='), { pass: null, hash: '' });
  assert.deepEqual(readPass('#qa-pass=%20%20'), { pass: null, hash: '' });
});

test('a percent-encoded pass is decoded', () => {
  assert.deepEqual(readPass('#qa-pass=a%2Bb'), { pass: 'a+b', hash: '' });
});
