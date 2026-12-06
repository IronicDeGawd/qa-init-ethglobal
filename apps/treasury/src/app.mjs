// The LLM treasury's HTTP app. Every outside dependency is passed in, so tests run with stubs.
// POST /v1/infer: no payment -> 402 with x402 v2 terms. With a payment: verify (facilitator) -> limits ->
// Claude -> settle (facilitator) -> answer with PAYMENT-RESPONSE. Nothing is settled when a limit refuses or
// Claude fails, so the caller is not charged. The treasury holds no Hedera key: the facilitator submits the
// payer's signed transfer.
import crypto from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { x402ResourceServer } from '@x402/core/server';
import { encodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentResponseHeader } from '@x402/core/http';
import { ExactHederaScheme } from '@x402/hedera/exact/server';
import { paymentOptions, paidUsd, matchPaid, validateRequest, worstCostUsd, llmCostUsd, checkLimits } from './rules.mjs';

const MAX_BODY_BYTES = 12 * 1024 * 1024; // two screenshots in base64 fit
const USED_TTL_MS = 15 * 60_000; // longer than a Hedera transaction stays valid

/**
 * @param {object} deps
 * @param {object} deps.cfg          from loadConfig
 * @param {object} deps.facilitator  x402 FacilitatorClient: getSupported(), verify(), settle()
 * @param {object} deps.claude       Anthropic-style client: messages.create()
 * @param {object} deps.store        usageToday(payer), record(call), todayByTier()
 * @param {() => Promise<{cent_equivalent:number, hbar_equivalent:number}>} deps.getRate  HBAR rate (mirror node)
 * @param {(...a) => void} [deps.log]
 */
export function createApp({ cfg, facilitator, claude, store, getRate, log = console.log }) {
  const x402 = new x402ResourceServer(facilitator).register(cfg.network, new ExactHederaScheme());
  let ready = null;
  const init = () => (ready ??= x402.initialize().catch((e) => { ready = null; throw e; }));

  // Calls still running count toward the limits, so parallel requests cannot overshoot them.
  const running = { usd: 0, byPayer: new Map() };
  // Payments already taken to Claude: a replayed payment header must not buy a second Claude call.
  const used = new Map();
  const fingerprint = (payload) => crypto.createHash('sha256').update(JSON.stringify(payload.payload ?? null)).digest('hex');

  const app = new Hono();
  const fail = (c, status, code, error, headers) => c.json({ error, code }, status, headers);

  app.get('/health', (c) => c.json({ ok: true, enabled: cfg.enabled, network: cfg.network, payTo: cfg.payTo }));

  app.get('/v1/stats', async (c) => {
    const rows = await store.todayByTier();
    const tier = (t) => {
      const settled = rows.filter((r) => r.tier === t && r.status === 'settled');
      const all = rows.filter((r) => r.tier === t);
      return { calls: sum(settled, 'calls'), incomeUsd: round(sum(settled, 'incomeUsd')), claudeCostUsd: round(sum(all, 'llmCostUsd')),
        unsettledCalls: sum(all, 'calls') - sum(settled, 'calls'), priceUsd: cfg.priceUsd[t], model: cfg.models[t] };
    };
    const byTier = { fast: tier('fast'), strong: tier('strong') };
    const total = (k) => byTier.fast[k] + byTier.strong[k];
    return c.json({ day: new Date().toISOString().slice(0, 10), enabled: cfg.enabled, network: cfg.network,
      calls: total('calls'), unsettledCalls: total('unsettledCalls'), incomeUsd: round(total('incomeUsd')),
      claudeCostUsd: round(total('claudeCostUsd')), dailyBudgetUsd: cfg.dailyBudgetUsd, byTier });
  });

  app.post('/v1/infer', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => fail(c, 413, 'too_large', 'The request body is too large.') }), async (c) => {
    if (!cfg.enabled) return fail(c, 503, 'disabled', 'The treasury is switched off (TREASURY_ENABLED is not 1).');
    const body = await c.req.json().catch(() => undefined);
    const v = validateRequest(body, cfg);
    if (!v.ok) return fail(c, 400, 'bad_request', v.error);
    const { tier, system, user, maxTokens, inputChars } = v.value;

    // Terms for this tier at today's rate.
    let requirements; let rate = null;
    try {
      await init();
      rate = await getRate().catch((e) => { log(`treasury: no HBAR rate (${e.message})`); return null; });
      requirements = await x402.buildPaymentRequirementsFromOptions(paymentOptions(tier, cfg, rate));
    } catch (e) {
      return fail(c, 503, 'cannot_quote', `The treasury cannot quote a price right now: ${e.message}`);
    }
    const resource = { url: new URL(c.req.url).pathname, description: `One Claude ${tier} call (${cfg.models[tier]})`, mimeType: 'application/json' };
    const askToPay = async (error) => {
      const pr = await x402.createPaymentRequiredResponse(requirements, resource, error);
      return c.json(pr, 402, { 'PAYMENT-REQUIRED': encodePaymentRequiredHeader(pr) });
    };

    const header = c.req.header('PAYMENT-SIGNATURE');
    if (!header) return askToPay('Payment required');
    let payload;
    try { payload = decodePaymentSignatureHeader(header); } catch { return askToPay('The PAYMENT-SIGNATURE header could not be read.'); }
    if (payload?.x402Version !== 2) return askToPay('Only x402 version 2 payments are accepted.');
    const requirement = matchPaid(payload.accepted, requirements);
    if (!requirement) return askToPay('The payment does not match the current terms for this tier; pay one of the options offered.');

    const key = fingerprint(payload);
    const now = Date.now();
    for (const [k, t] of used) if (now - t > USED_TTL_MS) used.delete(k);
    if (used.has(key)) return fail(c, 409, 'payment_reused', 'This payment was already used for a call. Sign a new one.');

    let verified;
    try { verified = await x402.verifyPayment(payload, requirement); } catch (e) {
      return fail(c, 502, 'verify_failed', `The facilitator could not verify the payment (${e.message}). You were not charged.`);
    }
    if (!verified?.isValid) return askToPay(`The payment is not valid: ${verified?.invalidMessage || verified?.invalidReason || 'rejected by the facilitator'}.`);
    const payer = verified.payer;

    const worstUsd = worstCostUsd(inputChars, maxTokens, cfg.llmPrice[tier]);
    let usage;
    try { usage = await store.usageToday(payer); } catch (e) {
      return fail(c, 503, 'books_unavailable', `The treasury cannot read its books right now (${e.message}). You were not charged.`);
    }
    const limit = checkLimits({ payer, worstUsd, usage: { payerCalls: usage.payerCalls + (running.byPayer.get(payer) ?? 0), llmCostUsd: usage.llmCostUsd + running.usd } }, cfg);
    if (!limit.ok) return fail(c, limit.status, limit.code, `${limit.error} You were not charged.`);

    used.set(key, now);
    running.usd += worstUsd; running.byPayer.set(payer, (running.byPayer.get(payer) ?? 0) + 1);
    try {
      const model = cfg.models[tier];
      let res;
      try {
        res = await claude.messages.create({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] });
      } catch (e) {
        used.delete(key); // nothing was spent: the same signed payment may be retried
        log(`treasury: Claude failed for ${payer} (${tier}): ${e.message}`);
        return fail(c, 502, 'claude_failed', `The Claude call failed (${String(e.message).slice(0, 200)}). You were not charged.`);
      }
      const llmCost = llmCostUsd(res.usage, cfg.llmPrice[tier]);
      const text = (res.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      const usageOut = { input_tokens: res.usage?.input_tokens ?? 0, output_tokens: res.usage?.output_tokens ?? 0 };
      const call = { payer, tier, model: res.model || model, asset: requirement.asset, amount: requirement.amount, llmCostUsd: llmCost,
        inputTokens: usageOut.input_tokens, outputTokens: usageOut.output_tokens };

      let settled;
      try { settled = await x402.settlePayment(payload, requirement); } catch (e) { settled = { success: false, errorReason: e.message }; }
      if (!settled?.success) {
        // The answer is withheld; the Claude cost is still booked so the daily budget stays honest.
        const why = settled?.errorMessage || settled?.errorReason || 'not confirmed';
        await store.record({ ...call, status: 'unsettled', error: String(why).slice(0, 500) }).catch((e) => log(`treasury: could not book an unsettled call: ${e.message}`));
        log(`treasury: settlement failed for ${payer} (${tier}): ${why}`);
        return fail(c, 402, 'settle_failed', `The payment could not be settled (${why}), so the answer is withheld. Check the payer account on the mirror node before retrying.`);
      }
      // An HBAR option is only offered when the rate is known, so paidUsd always has what it needs.
      await store.record({ ...call, status: 'settled', txId: settled.transaction, priceUsd: paidUsd(requirement, rate) })
        .catch((e) => log(`treasury: PAID CALL NOT BOOKED (${settled.transaction}): ${e.message}`));
      log(`treasury: ${payer} paid ${requirement.amount} of ${requirement.asset} for ${tier} (${settled.transaction}), Claude cost $${llmCost.toFixed(5)}`);
      return c.json({ text, model: call.model, usage: usageOut }, 200, { 'PAYMENT-RESPONSE': encodePaymentResponseHeader(settled) });
    } finally {
      running.usd -= worstUsd;
      const n = (running.byPayer.get(payer) ?? 1) - 1;
      if (n > 0) running.byPayer.set(payer, n); else running.byPayer.delete(payer);
    }
  });

  return { app, init };
}

const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
const round = (x) => +x.toFixed(6);
