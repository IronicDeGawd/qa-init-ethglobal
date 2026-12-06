// The treasury's rules. Pure: no network, no database, no keys.
// Config from env, prices (USD -> tinybars / token units), request checks, limit decisions, and matching a
// signed payment to the terms the treasury offered.

export const HBAR = '0.0.0';
const ENTITY = /^\d+\.\d+\.\d+$/;
const WHOLE = /^\d+$/;
const TIERS = ['fast', 'strong'];
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
// An image counts as this many input characters (about 1,600 tokens), the same estimate apps/agent/src/llm.mjs uses.
export const IMAGE_CHARS = 4800;

export const FACILITATOR_URL = { 'hedera:testnet': 'https://api.testnet.blocky402.com', 'hedera:mainnet': 'https://api.blocky402.com' };
export const MIRROR_URL = {
  'hedera:testnet': 'https://testnet.mirrornode.hedera.com/api/v1',
  'hedera:mainnet': 'https://mainnet-public.mirrornode.hedera.com/api/v1',
};

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const list = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Treasury settings from env. Throws on a setting that would make it unsafe or unusable. */
export function loadConfig(env = process.env) {
  const network = env.HEDERA_NETWORK === 'mainnet' ? 'hedera:mainnet' : 'hedera:testnet';
  const models = { fast: env.LLM_MODEL_FAST || 'claude-haiku-5-5', strong: env.LLM_MODEL_STRONG || 'claude-sonnet-5-5' };
  const cfg = {
    network,
    enabled: env.TREASURY_ENABLED === '1',
    payTo: env.LLM_TREASURY_ACCOUNT_ID || '',
    usdcToken: env.LLM_TREASURY_USDC_TOKEN || null,
    facilitatorUrl: env.X402_FACILITATOR_URL || FACILITATOR_URL[network],
    mirrorUrl: MIRROR_URL[network],
    allowedPayers: list(env.TREASURY_ALLOWED_PAYERS),
    models,
    priceUsd: { fast: num(env.TREASURY_PRICE_FAST_USD, 0.01), strong: num(env.TREASURY_PRICE_STRONG_USD, 0.05) },
    maxTokens: { fast: num(env.TREASURY_MAX_TOKENS_FAST, 1500), strong: num(env.TREASURY_MAX_TOKENS_STRONG, 3000) },
    maxInputChars: num(env.TREASURY_MAX_INPUT_CHARS, 60000),
    maxImages: num(env.TREASURY_MAX_IMAGES, 2),
    maxImageChars: num(env.TREASURY_MAX_IMAGE_CHARS, 4_000_000),
    callsPerPayerPerDay: num(env.TREASURY_CALLS_PER_PAYER_PER_DAY, 500),
    dailyBudgetUsd: num(env.TREASURY_DAILY_BUDGET_USD, 5),
    // USD per million tokens: the same env names and defaults as apps/agent/src/llm.mjs (conservative on purpose).
    llmPrice: {
      fast: { in: num(env.PRICE_FAST_IN, 2), out: num(env.PRICE_FAST_OUT, 10) },
      strong: { in: num(env.PRICE_STRONG_IN, 6), out: num(env.PRICE_STRONG_OUT, 30) },
    },
    host: env.TREASURY_HOST || '127.0.0.1',
    port: num(env.TREASURY_PORT, 18795),
  };
  if (!ENTITY.test(cfg.payTo)) throw new Error('LLM_TREASURY_ACCOUNT_ID must be a Hedera account id like 0.0.12345');
  if (cfg.usdcToken && !ENTITY.test(cfg.usdcToken)) throw new Error('LLM_TREASURY_USDC_TOKEN must be a Hedera token id like 0.0.456858');
  for (const p of cfg.allowedPayers) if (!ENTITY.test(p)) throw new Error(`TREASURY_ALLOWED_PAYERS: ${p} is not a Hedera account id`);
  const positive = { ...prefixed('TREASURY_PRICE', cfg.priceUsd), ...prefixed('TREASURY_MAX_TOKENS', cfg.maxTokens),
    TREASURY_MAX_INPUT_CHARS: cfg.maxInputChars, TREASURY_CALLS_PER_PAYER_PER_DAY: cfg.callsPerPayerPerDay,
    TREASURY_DAILY_BUDGET_USD: cfg.dailyBudgetUsd, TREASURY_PORT: cfg.port };
  for (const [k, v] of Object.entries(positive)) if (!(Number.isFinite(v) && v > 0)) throw new Error(`${k} must be a positive number`);
  if (!(Number.isInteger(cfg.maxImages) && cfg.maxImages >= 0)) throw new Error('TREASURY_MAX_IMAGES must be a whole number');
  return cfg;
}
const prefixed = (p, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}_${k.toUpperCase()}`, v]));

// ---------------------------------------------------------------- prices

/** USD -> tinybars at the mirror node rate ({ cent_equivalent, hbar_equivalent }), rounded up. Exact integer maths. */
export function usdToTinybars(usd, rate) {
  const cents = BigInt(rate?.cent_equivalent ?? 0); const hbars = BigInt(rate?.hbar_equivalent ?? 0);
  if (cents <= 0n || hbars <= 0n) throw new Error('no usable HBAR exchange rate');
  const micro = BigInt(Math.round(usd * 1e6)); // micro-USD
  // tinybars = usd / (cents / hbars / 100) * 1e8 = micro * hbars * 1e4 / cents
  const n = micro * hbars * 10_000n;
  return ((n + cents - 1n) / cents).toString();
}

/** USD -> smallest units of a USD-pegged token with `decimals` decimals, rounded up. */
export function usdToTokenUnits(usd, decimals = 6) {
  return String(Math.ceil(Number((usd * 10 ** decimals).toFixed(3))));
}

/**
 * Payment options for one call of a tier, in the shape x402ResourceServer.buildPaymentRequirementsFromOptions takes.
 * USDC first when configured (a stable price), then HBAR when a rate is known.
 */
export function paymentOptions(tier, cfg, rate) {
  const usd = cfg.priceUsd[tier];
  const base = { scheme: 'exact', network: cfg.network, payTo: cfg.payTo, maxTimeoutSeconds: 300 };
  const out = [];
  if (cfg.usdcToken) out.push({ ...base, price: { amount: usdToTokenUnits(usd, 6), asset: cfg.usdcToken } });
  if (rate) out.push({ ...base, price: { amount: usdToTinybars(usd, rate), asset: HBAR } });
  if (!out.length) throw new Error('cannot price a call: no HBAR rate and no USDC token configured');
  return out;
}

/** USD value of what was paid for an offered requirement. */
export function paidUsd(requirement, rate) {
  if (requirement.asset === HBAR) return Number(requirement.amount) * Number(rate.cent_equivalent) / Number(rate.hbar_equivalent) / 100 / 1e8;
  return Number(requirement.amount) / 1e6;
}

/**
 * Which offered requirement a signed payment pays, or null. `accepted` comes from the caller and is untrusted.
 * Everything must equal the offer except an HBAR amount, which may differ a little because the rate can move
 * between the 402 and the paid request: at least 98% of today's amount (more is the payer's choice).
 * Returns the offer with the amount actually signed, which is what the facilitator verifies and settles.
 */
export function matchPaid(accepted, offers) {
  if (!accepted || typeof accepted !== 'object' || !WHOLE.test(String(accepted.amount ?? ''))) return null;
  const amount = BigInt(accepted.amount);
  for (const o of offers) {
    if (accepted.scheme !== o.scheme || accepted.network !== o.network || accepted.asset !== o.asset || accepted.payTo !== o.payTo) continue;
    if (accepted.maxTimeoutSeconds !== o.maxTimeoutSeconds || accepted.extra?.feePayer !== o.extra?.feePayer) continue;
    const want = BigInt(o.amount);
    const min = o.asset === HBAR ? (want * 98n) / 100n : want;
    if (amount < min || (o.asset !== HBAR && amount !== want)) continue;
    return { ...o, amount: accepted.amount };
  }
  return null;
}

// ---------------------------------------------------------------- requests

/**
 * Check and clean a /v1/infer body. `user` is a string or content blocks (text and base64 images only).
 * @returns {{ ok: true, value: { tier, system, user, maxTokens, inputChars } } | { ok: false, error: string }}
 */
export function validateRequest(body, cfg) {
  const bad = (error) => ({ ok: false, error });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('The request body must be a JSON object.');
  const { tier, system = '', user } = body;
  if (!TIERS.includes(tier)) return bad('tier must be "fast" or "strong".');
  if (typeof system !== 'string') return bad('system must be a string.');
  let maxTokens = body.maxTokens ?? cfg.maxTokens[tier];
  if (!Number.isInteger(maxTokens) || maxTokens < 1) return bad('maxTokens must be a whole number of at least 1.');
  if (maxTokens > cfg.maxTokens[tier]) return bad(`maxTokens ${maxTokens} is over the ${tier} limit of ${cfg.maxTokens[tier]}.`);

  let blocks; let chars = system.length;
  if (typeof user === 'string') {
    if (!user.trim()) return bad('user must not be empty.');
    blocks = user; chars += user.length;
  } else if (Array.isArray(user) && user.length) {
    blocks = []; let images = 0;
    for (const b of user) {
      if (b?.type === 'text' && typeof b.text === 'string') { blocks.push({ type: 'text', text: b.text }); chars += b.text.length; }
      else if (b?.type === 'image' && b.source?.type === 'base64') {
        const { media_type: mediaType, data } = b.source;
        if (!IMAGE_TYPES.includes(mediaType)) return bad(`image type ${mediaType} is not allowed (png, jpeg, gif or webp only).`);
        if (typeof data !== 'string' || !BASE64.test(data)) return bad('image data must be base64.');
        if (data.length > cfg.maxImageChars) return bad(`an image is larger than the limit of ${cfg.maxImageChars} base64 characters.`);
        if (++images > cfg.maxImages) return bad(`at most ${cfg.maxImages} images per call.`);
        blocks.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data } }); chars += IMAGE_CHARS;
      } else return bad('user blocks must be {type:"text",text} or {type:"image",source:{type:"base64",...}}.');
    }
  } else return bad('user must be a non-empty string or a list of content blocks.');
  if (chars > cfg.maxInputChars) return bad(`the input is ${chars} characters, over the limit of ${cfg.maxInputChars}.`);
  return { ok: true, value: { tier, system, user: blocks, maxTokens, inputChars: chars } };
}

// ---------------------------------------------------------------- costs and limits

/** Highest Claude cost one call can reach (input estimated at 3 characters per token), USD. */
export function worstCostUsd(inputChars, maxTokens, price) {
  return (inputChars / 3 / 1e6) * price.in + (maxTokens / 1e6) * price.out;
}

/** Claude cost from the usage it reported, USD. */
export function llmCostUsd(usage, price) {
  return ((usage?.input_tokens ?? 0) / 1e6) * price.in + ((usage?.output_tokens ?? 0) / 1e6) * price.out;
}

/**
 * May this verified payer make this call now? Checked after the payment is verified and before Claude is called.
 * @param {{ payer: string|undefined, worstUsd: number, usage: { payerCalls: number, llmCostUsd: number } }} o
 *   usage: today's (UTC) settled calls by this payer and Claude spend, including calls still running.
 * @returns {{ ok: true } | { ok: false, status: number, code: string, error: string }}
 */
export function checkLimits({ payer, worstUsd, usage }, cfg) {
  if (!payer || !cfg.allowedPayers.includes(payer)) {
    return { ok: false, status: 403, code: 'payer_not_allowed',
      error: `Account ${payer ?? '(unknown)'} is not on the treasury's allowed list. It serves only the team's own agent accounts.` };
  }
  if (usage.payerCalls >= cfg.callsPerPayerPerDay) {
    return { ok: false, status: 429, code: 'payer_daily_limit',
      error: `Account ${payer} has used its ${cfg.callsPerPayerPerDay} calls for today (UTC). Try again tomorrow.` };
  }
  if (usage.llmCostUsd + worstUsd > cfg.dailyBudgetUsd) {
    return { ok: false, status: 503, code: 'daily_budget',
      error: `The treasury's Claude budget for today is used up ($${usage.llmCostUsd.toFixed(4)} of $${cfg.dailyBudgetUsd}). Try again tomorrow.` };
  }
  return { ok: true };
}
