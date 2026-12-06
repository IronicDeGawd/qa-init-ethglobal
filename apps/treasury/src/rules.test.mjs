import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loadConfig, usdToTinybars, usdToTokenUnits, paymentOptions, paidUsd, matchPaid, validateRequest,
  worstCostUsd, llmCostUsd, checkLimits, HBAR, IMAGE_CHARS,
} from './rules.mjs';

const env = { LLM_TREASURY_ACCOUNT_ID: '0.0.9000', TREASURY_ALLOWED_PAYERS: '0.0.7001, 0.0.7002' };
const cfg = loadConfig(env);
// 19.89 US cents per HBAR, the shape the mirror node's /network/exchangerate returns in current_rate.
const rate = { cent_equivalent: 596775, hbar_equivalent: 30000 };

test('config: safe defaults, testnet, off unless TREASURY_ENABLED=1', () => {
  assert.equal(cfg.network, 'hedera:testnet');
  assert.equal(cfg.enabled, false);
  assert.equal(loadConfig({ ...env, TREASURY_ENABLED: '1' }).enabled, true);
  assert.equal(loadConfig({ ...env, TREASURY_ENABLED: 'true' }).enabled, false);
  assert.equal(cfg.facilitatorUrl, 'https://api.testnet.blocky402.com');
  assert.deepEqual(cfg.allowedPayers, ['0.0.7001', '0.0.7002']);
  assert.deepEqual(cfg.priceUsd, { fast: 0.01, strong: 0.05 });
  assert.deepEqual(cfg.maxTokens, { fast: 1500, strong: 3000 });
  assert.equal(cfg.callsPerPayerPerDay, 500);
  assert.equal(cfg.dailyBudgetUsd, 5);
  assert.equal(cfg.host, '127.0.0.1');
  assert.equal(cfg.port, 18795);
  assert.deepEqual(cfg.models, { fast: 'claude-haiku-5-5', strong: 'claude-sonnet-5-5' });
});

test('config: mainnet picks the mainnet facilitator and mirror; an override wins', () => {
  const m = loadConfig({ ...env, HEDERA_NETWORK: 'mainnet' });
  assert.equal(m.network, 'hedera:mainnet');
  assert.equal(m.facilitatorUrl, 'https://api.blocky402.com');
  assert.match(m.mirrorUrl, /mainnet/);
  assert.equal(loadConfig({ ...env, X402_FACILITATOR_URL: 'https://f.example' }).facilitatorUrl, 'https://f.example');
});

test('config: an empty allowed list means nobody', () => {
  assert.deepEqual(loadConfig({ LLM_TREASURY_ACCOUNT_ID: '0.0.9000' }).allowedPayers, []);
});

test('config: refuses unusable settings', () => {
  assert.throws(() => loadConfig({}), /LLM_TREASURY_ACCOUNT_ID/);
  assert.throws(() => loadConfig({ LLM_TREASURY_ACCOUNT_ID: '0x12' }), /LLM_TREASURY_ACCOUNT_ID/);
  assert.throws(() => loadConfig({ ...env, LLM_TREASURY_USDC_TOKEN: 'USDC' }), /USDC_TOKEN/);
  assert.throws(() => loadConfig({ ...env, TREASURY_ALLOWED_PAYERS: '0.0.1,alice' }), /alice/);
  assert.throws(() => loadConfig({ ...env, TREASURY_PRICE_FAST_USD: '0' }), /TREASURY_PRICE_FAST/);
  assert.throws(() => loadConfig({ ...env, TREASURY_DAILY_BUDGET_USD: 'abc' }), /DAILY_BUDGET/);
  assert.throws(() => loadConfig({ ...env, TREASURY_MAX_IMAGES: '1.5' }), /MAX_IMAGES/);
});

test('prices: USD to tinybars at the mirror rate, rounded up', () => {
  // $0.01 at 19.8925 cents/HBAR = 0.05027020.2... HBAR
  assert.equal(usdToTinybars(0.01, rate), '5027021');
  assert.equal(usdToTinybars(0.05, rate), '25135102');
  // exact division does not round up
  assert.equal(usdToTinybars(1, { cent_equivalent: 10, hbar_equivalent: 1 }), '1000000000');
  assert.throws(() => usdToTinybars(0.01, { cent_equivalent: 0, hbar_equivalent: 1 }), /exchange rate/);
  assert.throws(() => usdToTinybars(0.01, undefined), /exchange rate/);
});

test('prices: USD to 6-decimal token units, without float noise', () => {
  assert.equal(usdToTokenUnits(0.01), '10000');
  assert.equal(usdToTokenUnits(0.05), '50000');
  assert.equal(usdToTokenUnits(0.07), '70000'); // 0.07 * 1e6 = 70000.00000000001 in floats
  assert.equal(usdToTokenUnits(0.0000015), '2');
});

test('payment options: USDC first when configured, HBAR when a rate is known', () => {
  const withUsdc = { ...cfg, usdcToken: '0.0.429274' };
  const o = paymentOptions('strong', withUsdc, rate);
  assert.deepEqual(o.map((x) => x.price.asset), ['0.0.429274', HBAR]);
  assert.equal(o[0].price.amount, '50000');
  assert.equal(o[1].price.amount, '25135102');
  assert.ok(o.every((x) => x.scheme === 'exact' && x.network === 'hedera:testnet' && x.payTo === '0.0.9000' && x.maxTimeoutSeconds === 300));
  assert.deepEqual(paymentOptions('fast', cfg, rate).map((x) => x.price.asset), [HBAR]);
  assert.deepEqual(paymentOptions('fast', withUsdc, null).map((x) => x.price.asset), ['0.0.429274']);
  assert.throws(() => paymentOptions('fast', cfg, null), /cannot price/);
});

test('paid USD value of HBAR and token payments', () => {
  assert.ok(Math.abs(paidUsd({ asset: HBAR, amount: '5027021' }, rate) - 0.01) < 1e-8);
  assert.equal(paidUsd({ asset: '0.0.429274', amount: '50000' }, rate), 0.05);
});

const offer = (over = {}) => ({ scheme: 'exact', network: 'hedera:testnet', amount: '5027023', asset: HBAR, payTo: '0.0.9000',
  maxTimeoutSeconds: 300, extra: { feePayer: '0.0.7162784' }, ...over });
const usdcOffer = offer({ asset: '0.0.429274', amount: '10000' });

test('matching: a payment for exactly the offer matches', () => {
  assert.deepEqual(matchPaid(offer(), [usdcOffer, offer()]), offer());
  assert.deepEqual(matchPaid(usdcOffer, [usdcOffer, offer()]), usdcOffer);
});

test('matching: an HBAR amount may drift a little with the rate, never far below', () => {
  assert.equal(matchPaid(offer({ amount: '4926482' }), [offer()]).amount, '4926482'); // 98% of 5027023, floored
  assert.equal(matchPaid(offer({ amount: '4926481' }), [offer()]), null);
  assert.equal(matchPaid(offer({ amount: '6000000' }), [offer()]).amount, '6000000');
});

test('matching: token amounts must be exact; every other field must equal the offer', () => {
  assert.equal(matchPaid({ ...usdcOffer, amount: '9999' }, [usdcOffer]), null);
  assert.equal(matchPaid({ ...usdcOffer, amount: '10001' }, [usdcOffer]), null);
  for (const bad of [
    { payTo: '0.0.666' }, { asset: '0.0.999' }, { network: 'hedera:mainnet' }, { scheme: 'upto' },
    { maxTimeoutSeconds: 3000 }, { extra: { feePayer: '0.0.666' } }, { extra: undefined },
    { amount: '-1' }, { amount: '1e9' }, { amount: undefined },
  ]) assert.equal(matchPaid(offer(bad), [offer()]), null, JSON.stringify(bad));
  assert.equal(matchPaid(null, [offer()]), null);
  assert.equal(matchPaid('x', [offer()]), null);
});

test('requests: a clean text request passes with the tier max as default maxTokens', () => {
  const r = validateRequest({ tier: 'fast', system: 'be brief', user: 'hello' }, cfg);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { tier: 'fast', system: 'be brief', user: 'hello', maxTokens: 1500, inputChars: 13 });
  assert.equal(validateRequest({ tier: 'strong', user: 'x', maxTokens: 3000 }, cfg).value.maxTokens, 3000);
});

test('requests: refuses bad tiers, bad maxTokens and too many answer tokens', () => {
  const err = (b) => { const r = validateRequest(b, cfg); assert.equal(r.ok, false); return r.error; };
  assert.match(err({ tier: 'opus', user: 'x' }), /tier/);
  assert.match(err({ user: 'x' }), /tier/);
  assert.match(err({ tier: 'fast', user: 'x', maxTokens: 1501 }), /over the fast limit of 1500/);
  assert.match(err({ tier: 'strong', user: 'x', maxTokens: 3001 }), /over the strong limit of 3000/);
  for (const maxTokens of [0, -1, 1.5, '100', true]) assert.match(err({ tier: 'fast', user: 'x', maxTokens }), /maxTokens/, String(maxTokens));
  assert.match(err(null), /JSON object/);
  assert.match(err([1]), /JSON object/);
  assert.match(err({ tier: 'fast', system: 5, user: 'x' }), /system/);
  assert.match(err({ tier: 'fast', user: '  ' }), /empty/);
  assert.match(err({ tier: 'fast', user: [] }), /non-empty/);
  assert.match(err({ tier: 'fast', user: 42 }), /non-empty/);
});

test('requests: counts system and user characters against the input limit', () => {
  const small = { ...cfg, maxInputChars: 10 };
  assert.equal(validateRequest({ tier: 'fast', system: '12345', user: '12345' }, small).ok, true);
  assert.match(validateRequest({ tier: 'fast', system: '12345', user: '123456' }, small).error, /11 characters, over the limit of 10/);
});

const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };

test('requests: content blocks keep only text and base64 images, rebuilt without extra fields', () => {
  const r = validateRequest({ tier: 'fast', system: '', user: [{ ...png, cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'what is shown?', extra: 1 }] }, cfg);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.user, [png, { type: 'text', text: 'what is shown?' }]);
  assert.equal(r.value.inputChars, IMAGE_CHARS + 14);
});

test('requests: refuses other blocks, bad images, too many or too large images', () => {
  const err = (user, c = cfg) => validateRequest({ tier: 'fast', user }, c).error;
  assert.match(err([{ type: 'tool_use', id: 'x' }]), /user blocks/);
  assert.match(err([{ type: 'image', source: { type: 'url', url: 'https://x' } }]), /user blocks/);
  assert.match(err([{ ...png, source: { ...png.source, media_type: 'image/svg+xml' } }]), /not allowed/);
  assert.match(err([{ ...png, source: { ...png.source, data: 'not base64!' } }]), /base64/);
  assert.match(err([png, png, png]), /at most 2 images/);
  assert.match(err([png], { ...cfg, maxImageChars: 4 }), /larger than the limit/);
  assert.match(err([png], { ...cfg, maxImages: 0 }), /at most 0 images/);
});

test('costs: worst case and actual, from the per-million price table', () => {
  const price = { in: 6, out: 30 };
  assert.ok(Math.abs(worstCostUsd(3000, 1000, price) - (0.006 + 0.03)) < 1e-12); // 1,000 input tokens + 1,000 answer tokens
  assert.ok(Math.abs(llmCostUsd({ input_tokens: 1000, output_tokens: 500 }, price) - 0.021) < 1e-12);
  assert.equal(llmCostUsd(undefined, price), 0);
});

test('limits: allowed payer under every limit passes', () => {
  assert.deepEqual(checkLimits({ payer: '0.0.7001', worstUsd: 0.1, usage: { payerCalls: 499, llmCostUsd: 4.9 } }, cfg), { ok: true });
});

test('limits: refuses a payer that is not allowed, or unknown, and everyone when the list is empty', () => {
  const r = checkLimits({ payer: '0.0.6666', worstUsd: 0, usage: { payerCalls: 0, llmCostUsd: 0 } }, cfg);
  assert.equal(r.status, 403); assert.equal(r.code, 'payer_not_allowed'); assert.match(r.error, /0\.0\.6666 is not on the treasury's allowed list/);
  assert.equal(checkLimits({ payer: undefined, worstUsd: 0, usage: { payerCalls: 0, llmCostUsd: 0 } }, cfg).status, 403);
  assert.equal(checkLimits({ payer: '0.0.7001', worstUsd: 0, usage: { payerCalls: 0, llmCostUsd: 0 } }, { ...cfg, allowedPayers: [] }).status, 403);
});

test('limits: calls per payer per day, then the daily Claude budget', () => {
  const calls = checkLimits({ payer: '0.0.7001', worstUsd: 0, usage: { payerCalls: 500, llmCostUsd: 0 } }, cfg);
  assert.equal(calls.status, 429); assert.equal(calls.code, 'payer_daily_limit'); assert.match(calls.error, /500 calls for today/);
  const budget = checkLimits({ payer: '0.0.7001', worstUsd: 0.2, usage: { payerCalls: 0, llmCostUsd: 4.81 } }, cfg);
  assert.equal(budget.status, 503); assert.equal(budget.code, 'daily_budget'); assert.match(budget.error, /budget for today is used up/);
});
