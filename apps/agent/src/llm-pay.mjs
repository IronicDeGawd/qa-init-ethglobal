// Paying the team's LLM treasury for Claude calls over x402. Pure: no network, no keys.
// llm.mjs does the paying; worker.mjs books the result with ledgerRows.
import { HBAR } from '@qa-init/x402/policy.mjs';

const ENTITY = /^\d+\.\d+\.\d+$/;
const USDC = { mainnet: '0.0.456858', testnet: '0.0.429274' };

/**
 * Treasury settings from env, or null when LLM_TREASURY_URL is not set (the agent then calls Anthropic directly).
 * Throws on a setting that would let the agent pay the wrong account or pay without a cap.
 */
export function treasuryConfig(env, network) {
  const url = env.LLM_TREASURY_URL || '';
  if (!url) return null;
  const payTo = env.LLM_TREASURY_ACCOUNT_ID || '';
  if (!ENTITY.test(payTo)) throw new Error('LLM_TREASURY_URL is set, so LLM_TREASURY_ACCOUNT_ID must be the treasury\'s Hedera account id (0.0.x)');
  const maxUsdc = Number(env.LLM_TREASURY_MAX_USDC || 0.06);
  // The strong tier costs $0.05, about 1 HBAR at $0.05 per HBAR; 3 leaves room for a lower HBAR price.
  const maxHbar = Number(env.LLM_TREASURY_MAX_HBAR || 3);
  if (!(maxUsdc > 0) || !(maxHbar > 0)) throw new Error('LLM_TREASURY_MAX_USDC and LLM_TREASURY_MAX_HBAR must be positive numbers');
  const usdc = env.LLM_TREASURY_USDC_TOKEN || USDC[network === 'mainnet' ? 'mainnet' : 'testnet'];
  return { url, payTo, maxUsdc, maxHbar, usdc };
}

/**
 * Payment rules for one Claude call, for paidFetch / pickRequirement.
 * HBAR is always allowed; USDC only when the agent holds at least one call's cap of it. Only the treasury may be paid.
 */
export function payRules({ payTo, maxUsdc, maxHbar, usdc, usdcBalance = 0 }) {
  const caps = { [HBAR]: Math.round(maxHbar * 1e8) };
  const usdcCap = Math.round(maxUsdc * 1e6);
  if (usdc && usdcBalance >= usdcCap) caps[usdc] = usdcCap;
  return { caps, prefer: usdc ? [usdc, HBAR] : [HBAR], payTo: [payTo] };
}

/** USD per tinybar from a mirror node exchange rate. */
export function usdPerTinybar(rate) {
  const v = rate?.cent_equivalent / rate?.hbar_equivalent / 100 / 1e8;
  if (!(v > 0)) throw new Error('no usable HBAR rate from the mirror node');
  return v;
}

/** The most one call can cost under these caps, in USD (for the local spend cap check before paying). */
export function worstPaidUsd(caps, perTinybar) {
  return Math.max(0, ...Object.entries(caps).map(([asset, cap]) => (asset === HBAR ? Number(cap) * perTinybar : Number(cap) / 1e6)));
}

/** The record of one call paid to the treasury, in the shape ledgerRows books (also used when no answer came back). */
export function treasuryCall({ payment, costUsd, model }) {
  return { model, costUsd, paidUsd: costUsd, txId: payment.txId, asset: payment.requirement.asset,
    amount: payment.requirement.amount, payTo: payment.seller };
}

/**
 * The error for a call the treasury settled but did not answer. It carries the paid call as e.paidCall so the
 * worker books the payment before failing the job.
 */
export function paidButUnanswered(status, call) {
  const e = new Error(`LLM treasury was paid (${call.txId}) but sent no answer (HTTP ${status})`);
  e.paidCall = call;
  return e;
}

/** Local spend file for one network (the testnet and mainnet agents must not share one cap). */
export function spendFileName(network) {
  return `llm-spend-${network === 'mainnet' ? 'mainnet' : 'testnet'}.json`;
}

/** Why a treasury call produced no paid answer, in plain words. */
export function treasuryRefusal(status, body, payment) {
  const said = body?.error ? `: ${String(body.error).slice(0, 300)}` : '';
  const code = body?.code ? ` [${body.code}]` : '';
  if (!payment) return `LLM treasury refused before asking for payment (HTTP ${status}${code})${said}`;
  return `LLM treasury did not settle the payment (HTTP ${status}${code}), so nothing was charged${said}`;
}

/**
 * LLM_COST ledger rows for a job's Claude calls (each call is what ask() returned).
 * Calls paid to the treasury get one row each with the transaction id. Calls made directly with the
 * Anthropic key are summed into one row with the plain note, as before.
 * @param {object[]} calls
 * @param {string} note  what the calls were for, e.g. 'Sonnet plan + Haiku judge'
 * @param {{ paidOnly?: boolean, keepZero?: boolean }} [o]  paidOnly: book only the treasury payments (a job that
 *   failed part-way). keepZero: book a $0 row when there is nothing else to book.
 * @returns {{ amountUsd: number, txId: string|null, note: string }[]}
 */
export function ledgerRows(calls, note, { paidOnly = false, keepZero = false } = {}) {
  const rows = [];
  let direct = 0;
  for (const c of calls) {
    if (c.txId) {
      rows.push({ amountUsd: -c.costUsd, txId: c.txId,
        note: `${note}: ${c.model} call paid to the LLM treasury ${c.payTo} over x402 (${c.amount} of ${c.asset})` });
    } else direct += c.costUsd ?? 0;
  }
  if (!paidOnly && (direct > 0 || (keepZero && !rows.length))) rows.unshift({ amountUsd: -direct, txId: null, note });
  return rows;
}
