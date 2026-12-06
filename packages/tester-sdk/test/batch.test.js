import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryStorage } from './memory-storage.js';
import { createBatcher, SEQ_KEY, STASH_KEY, SENT, RETRY, STOP } from '../src/core/batch.js';

test('take returns null when nothing was collected', () => {
  assert.equal(createBatcher(memoryStorage(), 's_1').take(), null);
});

test('take bundles events, errors and failed requests with increasing seq', () => {
  const b = createBatcher(memoryStorage(), 's_1');
  b.push({ type: 4 }); b.push({ type: 2 });
  b.pushConsoleError('TypeError: x');
  b.pushFailedRequest({ url: '/api/pay', status: 500 });
  const first = b.take();
  assert.deepEqual(first, { seq: 0, events: [{ type: 4 }, { type: 2 }], consoleErrors: ['TypeError: x'], failedRequests: [{ url: '/api/pay', status: 500 }] });
  assert.equal(b.take(), null);
  b.pushConsoleError('again');
  assert.equal(b.take().seq, 1);
});

test('seq keeps counting across page loads of the same session', () => {
  const st = memoryStorage();
  const page1 = createBatcher(st, 's_1');
  page1.push({}); page1.take(); page1.push({}); page1.take();
  const page2 = createBatcher(st, 's_1');
  page2.push({});
  assert.equal(page2.take().seq, 2);
});

test('a new session starts at seq 0', () => {
  const st = memoryStorage();
  const a = createBatcher(st, 's_1'); a.push({}); a.take();
  const b = createBatcher(st, 's_2'); b.push({});
  assert.equal(b.take().seq, 0);
});

test('error and request lists are capped and long text is cut', () => {
  const b = createBatcher(memoryStorage(), 's_1', { maxErrors: 2, maxRequests: 1 });
  b.pushConsoleError('x'.repeat(900)); b.pushConsoleError('b'); b.pushConsoleError('c');
  b.pushFailedRequest({ url: '/a', status: 404 }); b.pushFailedRequest({ url: '/b', status: 500 });
  const t = b.take();
  assert.equal(t.consoleErrors.length, 2);
  assert.equal(t.consoleErrors[0].length, 500);
  assert.deepEqual(t.failedRequests, [{ url: '/a', status: 404 }]);
});

test('flush sends batches in order and keeps a failed one for the next try', async () => {
  const b = createBatcher(memoryStorage(), 's_1');
  const sent = [];
  let fail = true;
  const send = async (batch) => { if (fail) return RETRY; sent.push(batch.seq); return SENT; };
  b.push({ n: 1 });
  assert.equal(await b.flush(send), RETRY);
  assert.equal(b.queued, 1);
  b.push({ n: 2 });
  fail = false;
  assert.equal(await b.flush(send), SENT);
  assert.deepEqual(sent, [0, 1]);
  assert.equal(b.hasPending(), false);
});

test('flush drops everything when the session is over', async () => {
  const b = createBatcher(memoryStorage(), 's_1');
  b.push({});
  assert.equal(await b.flush(async () => STOP), STOP);
  assert.equal(b.queued, 0);
});

test('the retry queue is bounded', async () => {
  const b = createBatcher(memoryStorage(), 's_1', { maxQueue: 2 });
  for (let i = 0; i < 4; i++) { b.push({ i }); await b.flush(async () => RETRY); }
  assert.equal(b.queued, 2);
});

test('batches stashed on unload are sent first on the next page', async () => {
  const st = memoryStorage();
  const page1 = createBatcher(st, 's_1');
  page1.push({ page: 1 });
  assert.equal(page1.stash(page1.drain()), true);
  assert.ok(st.getItem(STASH_KEY));

  const page2 = createBatcher(st, 's_1');
  page2.push({ page: 2 });
  const sent = [];
  await page2.flush(async (batch) => { sent.push([batch.seq, batch.events[0].page]); return SENT; });
  assert.deepEqual(sent, [[0, 1], [1, 2]]);
  assert.equal(st.getItem(STASH_KEY), null);
});

test('a stash from another session is discarded', async () => {
  const st = memoryStorage();
  const old = createBatcher(st, 's_old'); old.push({}); old.stash(old.drain());
  const b = createBatcher(st, 's_new');
  const sent = [];
  await b.flush(async (batch) => { sent.push(batch); return SENT; });
  assert.equal(sent.length, 0);
});

test('stash reports false when storage is full', () => {
  const b = createBatcher(memoryStorage({ quota: 50 }), 's_1');
  b.push({ big: 'x'.repeat(200) });
  assert.equal(b.stash(b.drain()), false);
});

test('reset clears the counter and the stash', () => {
  const st = memoryStorage();
  const b = createBatcher(st, 's_1');
  b.push({}); b.stash(b.drain());
  b.reset();
  assert.equal(st.getItem(SEQ_KEY), null);
  assert.equal(st.getItem(STASH_KEY), null);
});
