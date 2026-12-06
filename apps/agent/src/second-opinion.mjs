// The agent buys one of its own inputs: when it cannot decide a report, it pays another model for a second
// opinion over x402, from its own Hedera account. Off unless X402_SECOND_OPINION_URL is set.
// The opinion is advice for the developer who reviews the report. It never changes the verdict: the seller is a
// third party and its answer is untrusted.
import { makeBuyer, paidFetch, amountUsd, HBAR } from '@qa-init/x402';
import { NETWORK, OPERATOR_ID, operatorKeyDer, mirror, tokenBalance } from '@qa-init/hedera';
import { buildMessages, readOpinion } from './second-opinion-text.mjs';
import { usdPerTinybar } from './llm-pay.mjs';

const SELLER_URL = process.env.X402_SECOND_OPINION_URL || '';
// A different model family from the agent's own, sold on both testnet and mainnet (some of the seller's
// models are mainnet-only, and the payment rules then refuse them on testnet).
const MODEL = process.env.X402_SECOND_OPINION_MODEL || 'nvidia/nemotron-3-super-120b';
const MAX_USDC = Number(process.env.X402_MAX_USDC || 0.02);   // per purchase
const MAX_HBAR = Number(process.env.X402_MAX_HBAR || 0.5);    // per purchase
export const BUDGET_USD = Number(process.env.X402_BUDGET_USD || 0.5); // all purchases, ever
const USDC = NETWORK === 'mainnet' ? '0.0.456858' : '0.0.429274';

export const enabled = () => Boolean(SELLER_URL);

let buyer;
const getBuyer = () => (buyer ??= makeBuyer({ accountId: OPERATOR_ID, keyDer: operatorKeyDer(), network: `hedera:${NETWORK}` }));

/**
 * Buy a second opinion. Throws when no purchase happened; a caller should carry on without one.
 * @returns {Promise<{ text: string|null, costUsd: number, txId: string|null, asset: string, amount: string, seller: string, sellerHost: string, model: string }>}
 */
export async function buySecondOpinion({ report, reason, steps, errors }) {
  // Pay in USDC when the agent holds enough of it, else in HBAR.
  const caps = { [HBAR]: Math.round(MAX_HBAR * 1e8) };
  const usdcCap = Math.round(MAX_USDC * 1e6);
  if (await tokenBalance(OPERATOR_ID, USDC).catch(() => 0) >= usdcCap) caps[USDC] = usdcCap;
  // The rate is read before paying: a mirror-node error after the payment would leave it unbooked.
  const perTinybar = usdPerTinybar((await mirror('/network/exchangerate')).current_rate);

  const { response, payment } = await paidFetch(getBuyer(), SELLER_URL, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages: buildMessages({ report, reason, steps, errors }), max_tokens: 300 }),
  }, { caps, prefer: [USDC, HBAR] });

  if (!payment?.settled) throw new Error(`second opinion not bought: seller answered ${response.status} without a settlement`);
  const costUsd = amountUsd(payment.requirement, perTinybar);
  // Paid, so it is booked even when the answer turns out to be unusable.
  const text = response.ok ? readOpinion(await response.json().catch(() => null)) : null;
  return { text, costUsd, txId: payment.txId, asset: payment.requirement.asset, amount: payment.requirement.amount,
    seller: payment.seller, sellerHost: new URL(SELLER_URL).host, model: MODEL };
}
