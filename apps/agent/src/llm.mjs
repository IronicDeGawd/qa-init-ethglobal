// Budgeted Claude client: Sonnet + Haiku only, hard USD cap across all runs.
import Anthropic from '@anthropic-ai/sdk';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { treasuryConfig, payRules, usdPerTinybar, worstPaidUsd, treasuryRefusal } from './llm-pay.mjs';

dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true });

const MODELS = { fast: process.env.LLM_MODEL_FAST || 'claude-haiku-5-5', strong: process.env.LLM_MODEL_STRONG || 'claude-sonnet-5-5' };
const BUDGET = Number(process.env.LLM_BUDGET_USD || 50);
// USD per million tokens. Deliberately conservative (high) so the cap trips early.
// Override with real prices via env if needed.
const PRICE = {
  [MODELS.fast]: { in: Number(process.env.PRICE_FAST_IN || 2), out: Number(process.env.PRICE_FAST_OUT || 10) },
  [MODELS.strong]: { in: Number(process.env.PRICE_STRONG_IN || 6), out: Number(process.env.PRICE_STRONG_OUT || 30) },
};
const LEDGER = fileURLToPath(new URL('../../../data/llm-spend.json', import.meta.url));
const client = new Anthropic({ apiKey: process.env.CLAUDE_ANTHROPIC_KEY });
const TREASURY_URL = process.env.LLM_TREASURY_URL || '';

async function spent() {
  try { return JSON.parse(await readFile(LEDGER, 'utf8')); } catch { return { usd: 0, calls: 0 }; }
}

export async function ask(tier, system, user, maxTokens = 1500) {
  const model = MODELS[tier];
  if (process.env.FAULT_INJECT === 'llm') throw new Error('injected fault: llm unavailable');
  if (!model) throw new Error(`unknown tier ${tier}; only fast (Haiku) and strong (Sonnet) allowed`);
  const ledger = await spent();
  if (TREASURY_URL) return askTreasury(tier, model, system, user, maxTokens, ledger);
  // Worst case for this call must still fit under the cap.
  // user: a string, or content blocks (text + images). Images count as ~1,600 tokens each for the cap check.
  const userLen = typeof user === 'string' ? user.length : user.reduce((n, b) => n + (b.type === 'text' ? b.text.length : 4800), 0);
  const worst = ((userLen + system.length) / 3 / 1e6) * PRICE[model].in + (maxTokens / 1e6) * PRICE[model].out;
  if (ledger.usd + worst > BUDGET) throw new Error(`LLM budget cap reached: spent $${ledger.usd.toFixed(4)} of $${BUDGET}`);
  const t0 = Date.now();
  const res = await client.messages.create({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: user }] });
  const cost = (res.usage.input_tokens / 1e6) * PRICE[model].in + (res.usage.output_tokens / 1e6) * PRICE[model].out;
  ledger.usd += cost; ledger.calls += 1;
  await writeFile(LEDGER, JSON.stringify(ledger));
  const text = res.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
  return { text, model, ms: Date.now() - t0, usage: res.usage, costUsd: cost, totalUsd: ledger.usd };
}

// With LLM_TREASURY_URL set, the agent does not use the Anthropic key: it pays the team's LLM treasury on Hedera
// over x402 for each call, from its own operator account. costUsd is then the amount paid. See docs/treasury.md.
let buyer;
async function askTreasury(tier, model, system, user, maxTokens, ledger) {
  const [{ makeBuyer, paidFetch, amountUsd }, h] = await Promise.all([import('@qa-init/x402'), import('@qa-init/hedera')]);
  const cfg = treasuryConfig(process.env, h.NETWORK);
  buyer ??= makeBuyer({ accountId: h.OPERATOR_ID, keyDer: h.operatorKeyDer(), network: `hedera:${h.NETWORK}` });
  const perTinybar = usdPerTinybar((await h.mirror('/network/exchangerate')).current_rate);
  const rules = payRules({ ...cfg, usdcBalance: await h.tokenBalance(h.OPERATOR_ID, cfg.usdc).catch(() => 0) });
  // The most this call can cost is the payment cap; it must still fit under the local cap.
  const worst = worstPaidUsd(rules.caps, perTinybar);
  if (ledger.usd + worst > BUDGET) throw new Error(`LLM budget cap reached: spent $${ledger.usd.toFixed(4)} of $${BUDGET}`);
  const t0 = Date.now();
  const { response, payment } = await paidFetch(buyer, cfg.url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tier, system, user, maxTokens }),
  }, { ...rules, timeoutMs: 180_000 });
  const body = await response.json().catch(() => null);
  if (!payment?.settled) throw new Error(treasuryRefusal(response.status, body, payment));
  const cost = amountUsd(payment.requirement, perTinybar);
  ledger.usd += cost; ledger.calls += 1;
  await writeFile(LEDGER, JSON.stringify(ledger));
  if (!response.ok || typeof body?.text !== 'string') throw new Error(`LLM treasury was paid (${payment.txId}) but sent no answer (HTTP ${response.status})`);
  return { text: body.text, model: body.model || model, ms: Date.now() - t0, usage: body.usage, costUsd: cost, totalUsd: ledger.usd,
    txId: payment.txId, paidUsd: cost, asset: payment.requirement.asset, amount: payment.requirement.amount, payTo: payment.seller };
}

export function json(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON in model output: ' + text.slice(0, 200));
  return JSON.parse(m[0]);
}
