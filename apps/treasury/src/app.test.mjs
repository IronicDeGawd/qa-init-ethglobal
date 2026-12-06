// The treasury's HTTP flow with a stub facilitator and a stub Claude: no network, no keys, no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader, encodePaymentSignatureHeader } from '@x402/core/http';
import { createApp } from './app.mjs';
import { loadConfig, HBAR } from './rules.mjs';

const AGENT = '0.0.7001';
const FEE_PAYER = '0.0.7162784';
const TX = `${FEE_PAYER}@1700000000.000000001`;
const rate = { cent_equivalent: 596775, hbar_equivalent: 30000 };
const baseEnv = { LLM_TREASURY_ACCOUNT_ID: '0.0.9000', TREASURY_ALLOWED_PAYERS: AGENT, TREASURY_ENABLED: '1' };

function stubFacilitator({ payer = AGENT, valid = true, settle = { success: true, transaction: TX } } = {}) {
  const calls = { supported: 0, verify: [], settle: [] };
  return {
    calls,
    async getSupported() {
      calls.supported += 1;
      return { kinds: [{ x402Version: 2, scheme: 'exact', network: 'hedera:testnet', extra: { feePayer: FEE_PAYER } }], extensions: [], signers: {} };
    },
    async verify(p, r) { calls.verify.push(r); return valid ? { isValid: true, payer } : { isValid: false, invalidReason: 'invalid_signature', payer }; },
    async settle(p, r) {
      calls.settle.push(r);
      if (settle instanceof Error) throw settle;
      return { ...settle, network: r.network, payer };
    },
  };
}

function stubClaude({ fail = false, delayMs = 0 } = {}) {
  const calls = [];
  return {
    calls,
    messages: {
      async create(args) {
        calls.push(args);
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        if (fail) throw new Error('overloaded_error');
        return { model: args.model, content: [{ type: 'text', text: 'the answer' }], usage: { input_tokens: 1000, output_tokens: 200 } };
      },
    },
  };
}

function memStore({ payerCalls = 0, llmCostUsd = 0 } = {}) {
  const rows = [];
  return {
    rows,
    async usageToday(payer) {
      return { payerCalls: payerCalls + rows.filter((r) => r.payer === payer && r.status === 'settled').length,
        llmCostUsd: llmCostUsd + rows.reduce((n, r) => n + r.llmCostUsd, 0) };
    },
    async record(c) { rows.push(c); },
    async todayByTier() {
      const g = new Map();
      for (const r of rows) {
        const k = `${r.tier}|${r.status}`;
        const x = g.get(k) ?? { tier: r.tier, status: r.status, calls: 0, incomeUsd: 0, llmCostUsd: 0 };
        x.calls += 1; x.incomeUsd += r.priceUsd ?? 0; x.llmCostUsd += r.llmCostUsd;
        g.set(k, x);
      }
      return [...g.values()];
    },
  };
}

function setup({ env = {}, facilitator = stubFacilitator(), claude = stubClaude(), store = memStore() } = {}) {
  const cfg = loadConfig({ ...baseEnv, ...env });
  const { app } = createApp({ cfg, facilitator, claude, store, getRate: async () => rate, log: () => {} });
  return { app, cfg, facilitator, claude, store };
}

const body = (over = {}) => ({ tier: 'fast', system: 'be brief', user: 'is this a bug?', maxTokens: 300, ...over });
const post = (app, b, headers = {}) => app.request('/v1/infer', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });

/** What a buyer does: read the 402, sign (here: a fake transaction) for one option, send it back. */
async function pay(app, b = body(), pick = (accepts) => accepts[0], tamper = (x) => x) {
  const first = await post(app, b);
  assert.equal(first.status, 402);
  const pr = decodePaymentRequiredHeader(first.headers.get('PAYMENT-REQUIRED'));
  const payload = tamper({ x402Version: 2, resource: pr.resource, accepted: pick(pr.accepts), payload: { transaction: Buffer.from(`tx-${Math.random()}`).toString('base64') } });
  const header = encodePaymentSignatureHeader(payload);
  return { res: await post(app, b, { 'PAYMENT-SIGNATURE': header }), header, pr };
}

test('without payment: 402 with x402 v2 terms in the header and the body', async () => {
  const { app, facilitator, claude } = setup();
  const res = await post(app, body());
  assert.equal(res.status, 402);
  const fromHeader = decodePaymentRequiredHeader(res.headers.get('PAYMENT-REQUIRED'));
  assert.deepEqual(await res.json(), fromHeader);
  assert.equal(fromHeader.x402Version, 2);
  assert.equal(fromHeader.resource.url, '/v1/infer');
  assert.equal(fromHeader.accepts.length, 1);
  const [hbar] = fromHeader.accepts;
  assert.deepEqual(hbar, { scheme: 'exact', network: 'hedera:testnet', amount: '5027021', asset: HBAR, payTo: '0.0.9000',
    maxTimeoutSeconds: 300, extra: { feePayer: FEE_PAYER } });
  assert.equal(facilitator.calls.supported, 1);
  assert.equal(facilitator.calls.verify.length, 0);
  assert.equal(claude.calls.length, 0);
});

test('402 offers the USDC token first when configured, priced by tier', async () => {
  const { app } = setup({ env: { LLM_TREASURY_USDC_TOKEN: '0.0.429274' } });
  const pr = await (await post(app, body({ tier: 'strong', maxTokens: 3000 }))).json();
  assert.deepEqual(pr.accepts.map((a) => [a.asset, a.amount]), [['0.0.429274', '50000'], [HBAR, '25135102']]);
  assert.ok(pr.accepts.every((a) => a.extra.feePayer === FEE_PAYER));
});

test('paid: verify, Claude, settle, then the answer with PAYMENT-RESPONSE, booked with the tx id', async () => {
  const { app, facilitator, claude, store } = setup();
  const { res } = await pay(app);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: 'the answer', model: 'claude-haiku-5-5', usage: { input_tokens: 1000, output_tokens: 200 } });
  const settled = decodePaymentResponseHeader(res.headers.get('PAYMENT-RESPONSE'));
  assert.equal(settled.success, true);
  assert.equal(settled.transaction, TX);
  assert.equal(facilitator.calls.verify.length, 1);
  assert.equal(facilitator.calls.settle.length, 1);
  assert.deepEqual(claude.calls[0], { model: 'claude-haiku-5-5', max_tokens: 300, system: 'be brief', messages: [{ role: 'user', content: 'is this a bug?' }] });
  assert.equal(store.rows.length, 1);
  const row = store.rows[0];
  assert.equal(row.status, 'settled'); assert.equal(row.txId, TX); assert.equal(row.payer, AGENT); assert.equal(row.tier, 'fast');
  assert.equal(row.asset, HBAR); assert.equal(row.amount, '5027021');
  assert.ok(Math.abs(row.priceUsd - 0.01) < 1e-8);
  assert.ok(Math.abs(row.llmCostUsd - (1000 * 2 + 200 * 10) / 1e6) < 1e-12);
});

test('strong tier pays the strong price and calls Sonnet', async () => {
  const { app, claude, facilitator } = setup();
  const { res } = await pay(app, body({ tier: 'strong', maxTokens: 2000 }));
  assert.equal(res.status, 200);
  assert.equal(claude.calls[0].model, 'claude-sonnet-5-5');
  assert.equal(facilitator.calls.settle[0].amount, '25135102');
});

test('a payer that is not allowed is refused before Claude, and nothing is settled', async () => {
  const { app, claude, facilitator, store } = setup({ facilitator: stubFacilitator({ payer: '0.0.6666' }) });
  const { res } = await pay(app);
  assert.equal(res.status, 403);
  const j = await res.json();
  assert.equal(j.code, 'payer_not_allowed');
  assert.match(j.error, /0\.0\.6666 is not on the treasury's allowed list.*not charged/);
  assert.equal(claude.calls.length, 0);
  assert.equal(facilitator.calls.settle.length, 0);
  assert.equal(store.rows.length, 0);
});

test('an empty allowed list refuses everyone', async () => {
  const { app, claude } = setup({ env: { TREASURY_ALLOWED_PAYERS: '' } });
  assert.equal((await pay(app)).res.status, 403);
  assert.equal(claude.calls.length, 0);
});

test('over the daily Claude budget: refused before Claude, nothing settled', async () => {
  const { app, claude, facilitator } = setup({ store: memStore({ llmCostUsd: 4.999 }) }); // this call's worst case is about $0.003
  const { res } = await pay(app);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'daily_budget');
  assert.equal(claude.calls.length, 0);
  assert.equal(facilitator.calls.settle.length, 0);
});

test('over the calls per payer per day: refused before Claude', async () => {
  const { app, claude } = setup({ env: { TREASURY_CALLS_PER_PAYER_PER_DAY: '3' }, store: memStore({ payerCalls: 3 }) });
  const { res } = await pay(app);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).code, 'payer_daily_limit');
  assert.equal(claude.calls.length, 0);
});

test('parallel calls cannot overshoot the budget together', async () => {
  // Worst case of one fast call with 300 answer tokens is about $0.003; the budget fits one.
  const { app, claude } = setup({ env: { TREASURY_DAILY_BUDGET_USD: '0.004' }, claude: stubClaude({ delayMs: 50 }) });
  const [a, b] = await Promise.all([pay(app), pay(app)]);
  assert.deepEqual([a.res.status, b.res.status].sort(), [200, 503]);
  assert.equal(claude.calls.length, 1);
});

test('Claude failure: clear error, payment not settled, nothing booked, the same payment may retry', async () => {
  const claude = stubClaude({ fail: true });
  const { app, facilitator, store } = setup({ claude });
  const { res, header } = await pay(app);
  assert.equal(res.status, 502);
  const j = await res.json();
  assert.equal(j.code, 'claude_failed');
  assert.match(j.error, /overloaded_error.*not charged/);
  assert.equal(facilitator.calls.settle.length, 0);
  assert.equal(store.rows.length, 0);
  assert.equal(res.headers.get('PAYMENT-RESPONSE'), null);
  // Claude is back: the unsettled payment is still good for one call.
  claude.messages.create = async (args) => ({ model: args.model, content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } });
  const retry = await post(app, body(), { 'PAYMENT-SIGNATURE': header });
  assert.equal(retry.status, 200);
  assert.equal(facilitator.calls.settle.length, 1);
});

test('settlement failure: the answer is withheld and the Claude cost is still booked', async () => {
  for (const settle of [{ success: false, errorReason: 'insufficient_funds', transaction: '' }, new Error('facilitator timeout')]) {
    const { app, store } = setup({ facilitator: stubFacilitator({ settle }) });
    const { res } = await pay(app);
    assert.equal(res.status, 402);
    const j = await res.json();
    assert.equal(j.code, 'settle_failed');
    assert.equal(j.text, undefined);
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0].status, 'unsettled');
    assert.equal(store.rows[0].txId, undefined);
    assert.ok(store.rows[0].llmCostUsd > 0);
  }
});

test('a used payment cannot buy a second call', async () => {
  const { app, claude } = setup();
  const { res, header } = await pay(app);
  assert.equal(res.status, 200);
  const again = await post(app, body(), { 'PAYMENT-SIGNATURE': header });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, 'payment_reused');
  assert.equal(claude.calls.length, 1);
});

test('an invalid payment or a payment for other terms is refused with fresh terms, before Claude', async () => {
  const bad = setup({ facilitator: stubFacilitator({ valid: false }) });
  const r1 = (await pay(bad.app)).res;
  assert.equal(r1.status, 402);
  assert.match((await r1.json()).error, /not valid: invalid_signature/);
  assert.equal(bad.claude.calls.length, 0);

  const s = setup();
  for (const tamper of [
    (p) => ({ ...p, accepted: { ...p.accepted, amount: '1000' } }),          // underpays
    (p) => ({ ...p, accepted: { ...p.accepted, payTo: '0.0.6666' } }),       // someone else
    (p) => ({ ...p, accepted: { ...p.accepted, extra: { feePayer: '0.0.6666' } } }),
    (p) => ({ ...p, x402Version: 1 }),
  ]) {
    const r = (await pay(s.app, body(), undefined, tamper)).res;
    assert.equal(r.status, 402);
    assert.ok(r.headers.get('PAYMENT-REQUIRED'));
  }
  assert.equal(s.facilitator.calls.verify.length, 0);
  assert.equal(s.claude.calls.length, 0);

  const garbage = await post(s.app, body(), { 'PAYMENT-SIGNATURE': 'not-base64-json' });
  assert.equal(garbage.status, 402);
  assert.match((await garbage.json()).error, /could not be read/);
});

test('a payment for the fast price cannot buy a strong call', async () => {
  const { app, claude, facilitator } = setup();
  const first = await post(app, body());
  const pr = await first.json();
  const header = encodePaymentSignatureHeader({ x402Version: 2, resource: pr.resource, accepted: pr.accepts[0], payload: { transaction: 'dGVzdA==' } });
  const res = await post(app, body({ tier: 'strong' }), { 'PAYMENT-SIGNATURE': header });
  assert.equal(res.status, 402);
  assert.equal(facilitator.calls.verify.length, 0);
  assert.equal(claude.calls.length, 0);
});

test('oversized requests are refused with 400, paid or not, without touching the facilitator', async () => {
  const { app, facilitator, claude } = setup({ env: { TREASURY_MAX_INPUT_CHARS: '100' } });
  const cases = [body({ maxTokens: 1501 }), body({ user: 'x'.repeat(200) }), body({ tier: 'opus' })];
  for (const b of cases) {
    for (const headers of [{}, { 'PAYMENT-SIGNATURE': 'anything' }]) {
      const res = await post(app, b, headers);
      assert.equal(res.status, 400);
      assert.equal((await res.json()).code, 'bad_request');
    }
  }
  const huge = await app.request('/v1/infer', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(13 * 1024 * 1024) }, body: 'x'.repeat(13 * 1024 * 1024) });
  assert.equal(huge.status, 413);
  const notJson = await app.request('/v1/infer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
  assert.equal(notJson.status, 400);
  assert.equal(facilitator.calls.verify.length + facilitator.calls.settle.length, 0);
  assert.equal(claude.calls.length, 0);
});

test('switched off: 503 before asking for payment', async () => {
  const { app, facilitator } = setup({ env: { TREASURY_ENABLED: '0' } });
  const res = await post(app, body());
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'disabled');
  assert.equal(facilitator.calls.supported, 0);
});

test('facilitator down: 503 cannot quote, and it retries on the next request', async () => {
  const facilitator = stubFacilitator();
  const real = facilitator.getSupported;
  facilitator.getSupported = async () => { throw new Error('ECONNREFUSED'); };
  const { app } = setup({ facilitator });
  const res = await post(app, body());
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, 'cannot_quote');
  facilitator.getSupported = real;
  assert.equal((await post(app, body())).status, 402);
});

test('health and stats: today per tier, income only from settled calls, no payer ids', async () => {
  const { app } = setup();
  await pay(app);
  await pay(app, body({ tier: 'strong' }));
  const health = await (await app.request('/health')).json();
  assert.deepEqual(health, { ok: true, enabled: true, network: 'hedera:testnet', payTo: '0.0.9000' });
  const s = await (await app.request('/v1/stats')).json();
  assert.equal(s.calls, 2);
  assert.equal(s.unsettledCalls, 0);
  assert.ok(Math.abs(s.incomeUsd - 0.06) < 1e-6);
  assert.equal(s.byTier.fast.calls, 1);
  assert.equal(s.byTier.strong.calls, 1);
  assert.ok(s.claudeCostUsd > 0);
  assert.equal(s.dailyBudgetUsd, 5);
  assert.doesNotMatch(JSON.stringify(s), /0\.0\.7001/);
});
