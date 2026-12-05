// Budgeted Claude client: Sonnet + Haiku only, hard USD cap across all runs.
import Anthropic from '@anthropic-ai/sdk';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';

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

async function spent() {
  try { return JSON.parse(await readFile(LEDGER, 'utf8')); } catch { return { usd: 0, calls: 0 }; }
}

export async function ask(tier, system, user, maxTokens = 1500) {
  const model = MODELS[tier];
  if (process.env.FAULT_INJECT === 'llm') throw new Error('injected fault: llm unavailable');
  if (!model) throw new Error(`unknown tier ${tier}; only fast (Haiku) and strong (Sonnet) allowed`);
  const ledger = await spent();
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

export function json(text) {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no JSON in model output: ' + text.slice(0, 200));
  return JSON.parse(m[0]);
}
