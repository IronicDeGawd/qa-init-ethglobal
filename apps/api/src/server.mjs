// qa-init API (Phase 1). Implements the PRD's API contract.
// Runs next to the agent; the dashboard (Vercel) and the tester package call it.
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serve } from '@hono/node-server';
import { q, one, newId, sha256, enqueue, migrate } from '@qa-init/db';

const app = new Hono();
app.use('*', cors({ origin: (o) => o || '*', allowHeaders: ['content-type', 'authorization'], credentials: false }));

const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET || '1x0000000000000000000000000000000AA'; // Cloudflare always-pass test secret
const SESSION_HOURS = 2;
const err = (c, status, message) => c.json({ error: message }, status);

async function verifyTurnstile(token) {
  if (!token) return false;
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: new URLSearchParams({ secret: TURNSTILE_SECRET, response: token }),
  }).catch(() => null);
  if (!res?.ok) return false;
  return (await res.json()).success === true;
}

async function sessionFromAuth(c, sessionId) {
  const token = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const s = await one('SELECT * FROM sessions WHERE id=$1 AND token_hash=$2', [sessionId, sha256(token)]);
  if (!s || s.ended_at || new Date(s.expires_at) < new Date()) return null;
  return s;
}

const campaignOut = (r) => r && ({
  id: r.id, appUrl: r.app_url, status: r.status, budgetUsdc: Number(r.budget_usdc), spentUsdc: Number(r.spent_usdc),
  payouts: r.payouts, endsAt: r.ends_at, chainCampaignId: r.chain_campaign_id,
});
const reportOut = (r) => ({
  id: r.id, sessionId: r.session_id, title: r.title, expected: r.expected, actual: r.actual, verdict: r.verdict,
  severity: r.severity ?? undefined, reason: r.reason ?? undefined, evidence: r.evidence ?? undefined,
  payoutTx: r.payout_tx ?? undefined, hcsSeq: r.hcs_seq ?? undefined,
});

app.get('/health', (c) => c.json({ ok: true }));

// ---------------------------------------------------------------- campaigns
app.get('/api/campaigns', async (c) => c.json((await q('SELECT * FROM campaigns ORDER BY created_at DESC')).rows.map(campaignOut)));
app.get('/api/campaigns/:id', async (c) => {
  const r = await one('SELECT * FROM campaigns WHERE id=$1', [c.req.param('id')]);
  return r ? c.json(campaignOut(r)) : err(c, 404, 'not found');
});
app.post('/api/campaigns', async (c) => {
  const b = await c.req.json();
  if (!b.appUrl || !b.payouts || !b.endsAt || !b.developerAccountId) return err(c, 400, 'appUrl, payouts, endsAt, developerAccountId required');
  // Phase 1: the dashboard funds on-chain first and passes chainCampaignId + budget. Phase 2 verifies via mirror node.
  const id = newId('c');
  const r = await one(`INSERT INTO campaigns (id, chain_campaign_id, developer_account, app_url, test_account, payouts, budget_usdc, ends_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [id, b.chainCampaignId ?? null, b.developerAccountId, b.appUrl.replace(/\/$/, ''), b.testAccount ?? null, b.payouts, b.budgetUsdc ?? 0, b.endsAt]);
  return c.json(campaignOut(r), 201);
});
app.get('/api/campaigns/:id/sessions', async (c) => c.json((await q(
  'SELECT id, campaign_id, tester_id, started_at, ended_at, event_count, verdict FROM sessions WHERE campaign_id=$1 ORDER BY started_at DESC',
  [c.req.param('id')])).rows.map((s) => ({ id: s.id, campaignId: s.campaign_id, testerId: s.tester_id, startedAt: s.started_at,
  endedAt: s.ended_at ?? undefined, eventCount: s.event_count, verdict: s.verdict ?? undefined }))));
app.get('/api/campaigns/:id/reports', async (c) => c.json((await q(
  'SELECT * FROM reports WHERE campaign_id=$1 ORDER BY created_at DESC', [c.req.param('id')])).rows.map(reportOut)));

// ---------------------------------------------------------------- testers
app.post('/api/testers', async (c) => {
  const b = await c.req.json();
  if (!b.hederaAccountId || !b.evmAddress) return err(c, 400, 'hederaAccountId and evmAddress required');
  const existing = await one('SELECT * FROM testers WHERE hedera_account_id=$1', [b.hederaAccountId]);
  if (existing) return c.json({ id: existing.id });
  const id = newId('t');
  await q('INSERT INTO testers (id, hedera_account_id, evm_address, github) VALUES ($1,$2,$3,$4)',
    [id, b.hederaAccountId, b.evmAddress.toLowerCase(), b.github ?? null]);
  return c.json({ id }, 201);
});
app.get('/api/testers/:id', async (c) => {
  const t = await one('SELECT * FROM testers WHERE id=$1', [c.req.param('id')]);
  if (!t) return err(c, 404, 'not found');
  return c.json({ id: t.id, hederaAccountId: t.hedera_account_id, github: t.github, bondUsdc: Number(t.bond_usdc),
    earnedUsdc: Number(t.earned_usdc), ensName: t.ens_name ?? undefined });
});

// ---------------------------------------------------------------- tester sessions (called by the package)
app.post('/api/tester-sessions', async (c) => {
  const b = await c.req.json();
  const campaign = await one("SELECT * FROM campaigns WHERE id=$1 AND status='FUNDED'", [b.campaignId]);
  if (!campaign) return err(c, 404, 'campaign not found or not active');
  const tester = await one('SELECT * FROM testers WHERE id=$1', [b.testerId]);
  if (!tester) return err(c, 404, 'unknown tester id');
  if (!(await verifyTurnstile(b.turnstileToken))) return err(c, 403, 'bot check failed');
  if (b.botd?.bot === true) return err(c, 403, 'automation detected');
  const token = crypto.randomBytes(32).toString('base64url');
  const id = newId('s');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600e3);
  await q('INSERT INTO sessions (id, campaign_id, tester_id, token_hash, bot_checks, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, campaign.id, tester.id, sha256(token), { botd: b.botd ?? null, turnstile: true }, expiresAt]);
  return c.json({ sessionId: id, token, expiresAt: expiresAt.toISOString() }, 201);
});

app.post('/api/tester-sessions/:id/events', async (c) => {
  const s = await sessionFromAuth(c, c.req.param('id'));
  if (!s) return err(c, 401, 'invalid or expired session');
  const b = await c.req.json();
  if (!Array.isArray(b.events) || typeof b.seq !== 'number') return err(c, 400, 'seq and events required');
  await q(`INSERT INTO session_events (session_id, seq, events, console_errors, failed_requests) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (session_id, seq) DO NOTHING`,
    [s.id, b.seq, JSON.stringify(b.events), JSON.stringify(b.consoleErrors ?? []), JSON.stringify(b.failedRequests ?? [])]);
  await q('UPDATE sessions SET event_count = event_count + $2 WHERE id=$1', [s.id, b.events.length]);
  return c.body(null, 204);
});

app.post('/api/tester-sessions/:id/end', async (c) => {
  const s = await sessionFromAuth(c, c.req.param('id'));
  if (!s) return err(c, 401, 'invalid or expired session');
  await q('UPDATE sessions SET ended_at=now() WHERE id=$1', [s.id]);
  return c.body(null, 204);
});

app.post('/api/reports', async (c) => {
  const b = await c.req.json();
  const s = await sessionFromAuth(c, b.sessionId);
  if (!s) return err(c, 401, 'invalid or expired session');
  if (!b.title || !b.actual) return err(c, 400, 'title and actual required');
  const id = newId('r');
  await q(`INSERT INTO reports (id, session_id, campaign_id, tester_id, title, expected, actual, at_ts)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, s.id, s.campaign_id, s.tester_id, b.title, b.expected ?? '', b.actual, b.atTimestamp ?? Date.now()]);
  await enqueue('verify_report', { reportId: id });
  return c.json({ reportId: id }, 201);
});

// ---------------------------------------------------------------- ledger
app.get('/api/ledger', async (c) => c.json((await q('SELECT * FROM ledger ORDER BY at DESC LIMIT 500')).rows.map((l) => ({
  at: l.at, kind: l.kind, amountUsd: Number(l.amount_usd), txId: l.tx_id ?? undefined, hcsSeq: l.hcs_seq ?? undefined, note: l.note ?? undefined,
}))));

// ---------------------------------------------------------------- start
await migrate(await readFile(new URL('../sql/001_init.sql', import.meta.url), 'utf8'));
const port = Number(process.env.API_PORT || 18790);
serve({ fetch: app.fetch, port });
console.log(`qa-init API on :${port}`);
