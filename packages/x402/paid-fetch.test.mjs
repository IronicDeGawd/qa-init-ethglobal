import test from 'node:test';
import assert from 'node:assert/strict';
import { paidFetch, sellerUrlAllowed, HBAR } from './index.mjs';

const USDC = '0.0.456858';
const accepts = [
  { scheme: 'exact', network: 'hedera:mainnet', amount: '5962743', asset: HBAR, payTo: '0.0.10976418', extra: { feePayer: '0.0.10571514' } },
  { scheme: 'exact', network: 'hedera:mainnet', amount: '3000', asset: USDC, payTo: '0.0.10976418', extra: { feePayer: '0.0.10571514' } },
];
const rules = { caps: { [USDC]: 20000, [HBAR]: 50_000_000 }, prefer: [USDC, HBAR] };

/** A buyer whose signer is a stub: records what it was asked to sign. */
function fakeBuyer() {
  const signed = [];
  return {
    signed, accountId: '0.0.10978013', network: 'hedera:mainnet', setCaps: () => {},
    http: {
      getPaymentRequiredResponse: (_get, body) => body,
      createPaymentPayload: async (required) => { signed.push(required.accepts); return { accepted: required.accepts[0] }; },
      encodePaymentSignatureHeader: (payload) => ({ 'PAYMENT-SIGNATURE': `signed:${payload.accepted.asset}` }),
      getPaymentSettleResponse: (get) => { const h = get('PAYMENT-RESPONSE'); if (!h) throw new Error('none'); return JSON.parse(h); },
    },
  };
}

/** A seller: 402 until the request carries a payment header. */
function seller({ settle = { success: true, transaction: '0.0.10571514@1700000000.000000001' }, offer = accepts } = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, redirect: init.redirect });
    if (!init.headers['PAYMENT-SIGNATURE']) return new Response(JSON.stringify({ x402Version: 2, accepts: offer }), { status: 402 });
    return new Response(JSON.stringify({ answer: 42 }), { status: 200, headers: settle ? { 'PAYMENT-RESPONSE': JSON.stringify(settle) } : {} });
  };
  return { calls, fetchImpl };
}

test('pays when asked and returns the seller answer with the settlement', async () => {
  const buyer = fakeBuyer(); const s = seller();
  const { response, payment } = await paidFetch(buyer, 'https://seller.example/v1', { method: 'POST', headers: { 'content-type': 'application/json' } }, rules, s.fetchImpl);
  assert.deepEqual(await response.json(), { answer: 42 });
  assert.equal(payment.settled, true);
  assert.equal(payment.txId, '0.0.10571514@1700000000.000000001');
  assert.equal(payment.requirement.asset, USDC);
  assert.equal(payment.seller, '0.0.10976418');
  assert.equal(s.calls.length, 2);
  assert.equal(s.calls[1].headers['PAYMENT-SIGNATURE'], `signed:${USDC}`);
  assert.equal(s.calls[1].headers['content-type'], 'application/json');
  assert.equal(s.calls[0].redirect, 'error');
});

test('hands the signer only the option it chose', async () => {
  const buyer = fakeBuyer();
  await paidFetch(buyer, 'https://seller.example/v1', {}, rules, seller().fetchImpl);
  assert.equal(buyer.signed.length, 1);
  assert.deepEqual(buyer.signed[0].map((r) => r.asset), [USDC]);
});

test('does not pay when the seller does not ask', async () => {
  const buyer = fakeBuyer();
  const { response, payment } = await paidFetch(buyer, 'https://seller.example/free', {}, rules, async () => new Response('ok'));
  assert.equal(payment, null);
  assert.equal(await response.text(), 'ok');
  assert.equal(buyer.signed.length, 0);
});

test('signs nothing when every option breaks the rules', async () => {
  const buyer = fakeBuyer(); const s = seller();
  await assert.rejects(paidFetch(buyer, 'https://seller.example/v1', {}, { caps: { [USDC]: 100 } }, s.fetchImpl), /no acceptable payment option.*over the cap/);
  assert.equal(buyer.signed.length, 0);
  assert.equal(s.calls.length, 1);
});

test('reports an unconfirmed settlement as not settled', async () => {
  for (const settle of [null, { success: false, errorReason: 'insufficient_funds' }]) {
    const { payment } = await paidFetch(fakeBuyer(), 'https://seller.example/v1', {}, rules, seller({ settle }).fetchImpl);
    assert.equal(payment.settled, false);
  }
});

test('refuses sellers that are not https', async () => {
  await assert.rejects(paidFetch(fakeBuyer(), 'http://seller.example/v1', {}, rules, seller().fetchImpl), /only https/);
});

test('allows plain http only to loopback hosts', async () => {
  for (const url of ['http://127.0.0.1:18795/v1/infer', 'http://[::1]:18795/v1/infer', 'http://localhost:18795/v1/infer']) {
    const { payment } = await paidFetch(fakeBuyer(), url, {}, rules, seller().fetchImpl);
    assert.equal(payment.settled, true, url);
  }
  for (const url of ['http://10.0.0.5/v1', 'http://127.0.0.2/v1', 'http://localhost.evil.example/v1', 'http://127.0.0.1.nip.io/v1', 'ftp://127.0.0.1/v1']) {
    const s = seller();
    await assert.rejects(paidFetch(fakeBuyer(), url, {}, rules, s.fetchImpl), /only https/, url);
    assert.equal(s.calls.length, 0, url);
  }
  assert.equal(sellerUrlAllowed('https://seller.example/v1'), true);
});

test('pays only an expected payee when one is pinned', async () => {
  const buyer = fakeBuyer();
  await assert.rejects(paidFetch(buyer, 'https://seller.example/v1', {}, { ...rules, payTo: ['0.0.555'] }, seller().fetchImpl), /not an expected payee/);
  assert.equal(buyer.signed.length, 0);
  const { payment } = await paidFetch(fakeBuyer(), 'https://seller.example/v1', {}, { ...rules, payTo: ['0.0.10976418'] }, seller().fetchImpl);
  assert.equal(payment.seller, '0.0.10976418');
});
