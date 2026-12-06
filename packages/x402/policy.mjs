// Which x402 payment terms the agent is willing to sign. Pure: no network, no keys.
// A seller's 402 response is untrusted input, so every field is checked before anything is signed.

export const HBAR = '0.0.0';

/** Facilitator fee payers the agent trusts, per network (Blocky402 `/supported`, read 2026-12-06). */
export const TRUSTED_FEE_PAYERS = {
  'hedera:testnet': ['0.0.7162784'],
  'hedera:mainnet': ['0.0.10571514'],
};

const ENTITY = /^\d+\.\d+\.\d+$/;
const WHOLE = /^\d+$/;

/**
 * Pick the first payment option the agent accepts, or say why none fits.
 * @param {object[]} accepts  `accepts` from the seller's PaymentRequired
 * @param {{ network: string, payer: string, caps: Record<string, bigint|number|string>, feePayers?: string[], prefer?: string[], payTo?: string[] }} rules
 *   caps: highest amount per asset in its smallest unit (tinybars for 0.0.0); an asset without a cap is refused.
 *   prefer: asset ids in order of preference; assets not listed come last.
 *   payTo: when given, the only accounts the agent will pay (e.g. the team's own LLM treasury).
 * @returns {{ ok: true, requirement: object } | { ok: false, reasons: string[] }}
 */
export function pickRequirement(accepts, rules) {
  const { network, payer, caps = {}, prefer = [], payTo } = rules;
  const feePayers = rules.feePayers ?? TRUSTED_FEE_PAYERS[network] ?? [];
  const reasons = [];
  const fits = [];
  for (const r of Array.isArray(accepts) ? accepts : []) {
    const why = refuse(r, { network, payer, caps, feePayers, payTo });
    if (why) reasons.push(`${r?.asset ?? '?'} on ${r?.network ?? '?'}: ${why}`);
    else fits.push(r);
  }
  if (!fits.length) return { ok: false, reasons: reasons.length ? reasons : ['seller offered no payment options'] };
  const rank = (r) => { const i = prefer.indexOf(r.asset); return i < 0 ? prefer.length : i; };
  fits.sort((a, b) => rank(a) - rank(b));
  return { ok: true, requirement: fits[0] };
}

function refuse(r, { network, payer, caps, feePayers, payTo }) {
  if (!r || typeof r !== 'object') return 'not an object';
  if (r.scheme !== 'exact') return `scheme ${r.scheme} is not supported`;
  if (r.network !== network) return 'different network';
  if (!ENTITY.test(String(r.asset ?? ''))) return 'asset is not a Hedera entity id';
  if (!ENTITY.test(String(r.payTo ?? ''))) return 'payTo is not a Hedera account id';
  if (r.payTo === payer) return 'payTo is the agent itself';
  if (payTo && !payTo.includes(r.payTo)) return `payTo ${r.payTo} is not an expected payee`;
  const method = r.extra?.assetTransferMethod;
  if (method && method !== 'cryptoTransfer') return `transfer method ${method} is not supported`;
  if (!feePayers.includes(r.extra?.feePayer)) return `fee payer ${r.extra?.feePayer ?? 'missing'} is not trusted`;
  if (r.extra.feePayer === payer) return 'fee payer is the agent itself';
  if (!WHOLE.test(String(r.amount ?? ''))) return 'amount is not a whole number';
  const amount = BigInt(r.amount);
  if (amount <= 0n) return 'amount is zero';
  if (caps[r.asset] === undefined) return 'asset is not on the allowed list';
  if (amount > BigInt(caps[r.asset])) return `amount ${r.amount} is over the cap ${caps[r.asset]}`;
  return null;
}

/** USD value of a payment. HBAR needs the current rate (USD per tinybar); tokens are treated as 6-decimal USDC. */
export function amountUsd(requirement, usdPerTinybar) {
  const n = Number(requirement.amount);
  if (requirement.asset === HBAR) {
    if (!(usdPerTinybar > 0)) throw new Error('HBAR price is needed to value an HBAR payment');
    return n * usdPerTinybar;
  }
  return n / 1e6;
}
