// qa-init LLM treasury: owns the Claude key and sells Claude calls to the team's own agent over x402 on Hedera.
// Env comes from the repo-root .env (loaded by @qa-init/db). See docs/treasury.md.
import { readFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { serve } from '@hono/node-server';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { q, migrate } from '@qa-init/db';
import { loadConfig } from './rules.mjs';
import { pgStore } from './store.mjs';
import { createApp } from './app.mjs';

const RATE_TTL_MS = 10 * 60_000;

/** The mirror node's current HBAR rate, cached for ten minutes. */
function mirrorRate(mirrorUrl) {
  let cached = null;
  return async () => {
    if (cached && Date.now() - cached.at < RATE_TTL_MS) return cached.rate;
    const res = await fetch(`${mirrorUrl}/network/exchangerate`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`mirror node answered ${res.status}`);
    const rate = (await res.json()).current_rate;
    if (!(rate?.cent_equivalent > 0 && rate?.hbar_equivalent > 0)) throw new Error('mirror node gave no usable rate');
    cached = { rate, at: Date.now() };
    return rate;
  };
}

const cfg = loadConfig();
if (!process.env.CLAUDE_ANTHROPIC_KEY) throw new Error('CLAUDE_ANTHROPIC_KEY is not set');
await migrate(await readFile(new URL('../sql/001_init.sql', import.meta.url), 'utf8'));

const { app, init } = createApp({
  cfg,
  facilitator: new HTTPFacilitatorClient({ url: cfg.facilitatorUrl, timeoutMs: 60_000 }),
  claude: new Anthropic({ apiKey: process.env.CLAUDE_ANTHROPIC_KEY }),
  store: pgStore(q),
  getRate: mirrorRate(cfg.mirrorUrl),
});
// Load the facilitator's /supported now; if it is down, the first paid request retries.
await init().catch((e) => console.error(`treasury: facilitator not reachable yet (${e.message})`));

serve({ fetch: app.fetch, port: cfg.port, hostname: cfg.host });
console.log(`qa-init LLM treasury on ${cfg.host}:${cfg.port} | ${cfg.network} | pay to ${cfg.payTo} | `
  + `${cfg.enabled ? 'ENABLED' : 'switched off (TREASURY_ENABLED != 1)'} | ${cfg.allowedPayers.length} allowed payer(s)`);
