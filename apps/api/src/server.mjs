// qa-init API. Implements the PRD's API contract.
// Runs next to the agent; the dashboard (Vercel) and the tester package call it.
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { serve } from '@hono/node-server';
import { q, one, newId, sha256, enqueue, migrate, withTx } from '@qa-init/db';
import { deployment, onchainCampaign, hasBond, evmOf, NETWORK, HASHSCAN } from '@qa-init/hedera';
import { assertPublicUrl } from '@qa-init/netguard';
import { reviewRefusal, chainRefusal, REVIEW_ERRORS, reportInputError, eventBatchError, capList, isJsonObject,
  campaignRail, railFilterError, tachiAddressError, tachiSessionRefusal, isEvmAddress, TACHI_OFF,
  PASS_TTL_MS, PASS_INVALID, ORIGIN_MISMATCH, passRefusal, originMatches } from './rules.mjs';
import { campaignOut, reportOut, testerReportOut, testerOut, campaignListQuery, TESTER_REPORTS_LIMIT } from './out.mjs';
import { railEnabled, tachiRailInfo, readOnlyTachiChain } from '../../../packages/tachi/rail.mjs';

const app = new Hono();
app.use('*', cors({ origin: (o) => o || '*', allowHeaders: ['content-type', 'authorization', 'x-dev-token'], credentials: false }));

const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET || '1x0000000000000000000000000000000AA'; // Cloudflare always-pass test secret
const SESSION_HOURS = 2;
const MAX_REPORTS_PER_SESSION = 5;
const MIN_EVENTS_FOR_SESSION_REVIEW = 20;
const NO_EVENTS = 'this session has recorded nothing yet: use the app for a moment, then report the bug';
const SKIP_CHAIN_CHECKS = process.env.SKIP_CHAIN_CHECKS === '1'; // local UI dev only
const err = (c, status, message) => c.json({ error: message }, status);
const refusal = (c, no) => c.json({ error: no.error, ...(no.code ? { code: no.code } : {}) }, no.status);

// Settlement rails. The API holds no key: Tachi is read through a read-only chain object, built on first use.
const TACHI_ON = railEnabled();
let tachiP = null;
const tachiChain = () => {
  if (!TACHI_ON) return Promise.reject(new Error(TACHI_OFF));
  return (tachiP ??= readOnlyTachiChain().catch((e) => { tachiP = null; throw e; }));
};
/** Read-only chain calls for a rail: { onchainCampaign(id), hasBond(addr) }, same shapes on both rails. */
const reads = (rail) => (rail === 'tachi'
  ? { onchainCampaign: async (id) => (await tachiChain()).onchainCampaign(id), hasBond: async (a) => (await tachiChain()).hasBond(a) }
  : { onchainCampaign, hasBond });
/** The address a tester is paid and bonded at on a rail. */
const testerAddr = (rail, t) => (rail === 'tachi' ? t.tachi_address : t.evm_address);
const BAD_JSON = 'request body must be a JSON object';
/** The request's JSON object, or null when the body is missing, not JSON, or not an object (the route answers 400). */
async function jsonBody(c) {
  try { const b = await c.req.json(); return isJsonObject(b) ? b : null; } catch { return null; }
}

// Size and rate limits for everything that writes. rrweb batches with a full page snapshot can be large, hence 5 MB.
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const WRITES_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MIN || 240);
app.use('/api/*', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => err(c, 413, 'request body too large') }));
const hits = new Map(); // ip -> { n, resetAt }
app.use('/api/*', async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'OPTIONS') return next();
  const ip = (c.req.header('x-forwarded-for') || '').split(',')[0].trim() || c.env?.incoming?.socket?.remoteAddress || 'unknown';
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || h.resetAt <= now) hits.set(ip, { n: 1, resetAt: now + 60_000 });
  else if (++h.n > WRITES_PER_MINUTE) return err(c, 429, 'too many requests, slow down');
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  return next();
});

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

/** Developer endpoints: the token returned once by POST /api/campaigns, sent as x-dev-token. */
async function devCampaign(c, campaignId) {
  const t = c.req.header('x-dev-token');
  if (!t) return null;
  return one('SELECT * FROM campaigns WHERE id=$1 AND dev_token_hash=$2', [campaignId, sha256(t)]);
}

app.get('/health', (c) => c.json({ ok: true }));
app.get('/api/agent', (c) => {
  const d = deployment();
  return c.json({ network: NETWORK, escrowContractId: d.escrowContractId, usdcTokenId: d.usdcTokenId, verdictsTopicId: d.verdictsTopicId,
    ledgerTopicId: d.ledgerTopicId, agentProfileTopicId: d.agentProfileTopicId, uaid: d.uaid, links: { ...d.links, hashscan: HASHSCAN },
    fees: { payoutFeeRate: 0.1, reportFeeUsdc: 0.05, bondUsdc: 0.5, slashUsdc: 0.1 },
    rails: [{ id: 'hedera' }, ...(TACHI_ON ? [tachiRailInfo()] : [])] });
});

// ---------------------------------------------------------------- campaigns
// ?developer=0.0.x (or a Tachi developer's 0x address) lists only the campaigns that account funded; ?rail= one rail.
app.get('/api/campaigns', async (c) => {
  const bad = railFilterError(c.req.query('rail'));
  if (bad) return err(c, 400, bad);
  const dev = c.req.query('developer');
  const { text, params } = campaignListQuery(isEvmAddress(dev) ? dev.toLowerCase() : dev, c.req.query('rail'));
  return c.json((await q(text, params)).rows.map(campaignOut));
});
app.get('/api/campaigns/:id', async (c) => {
  const r = await one('SELECT * FROM campaigns WHERE id=$1', [c.req.param('id')]);
  return r ? c.json(campaignOut(r)) : err(c, 404, 'not found');
});
app.post('/api/campaigns', async (c) => {
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  if (!b.appUrl || !b.payouts || !b.developerAccountId || !b.chainCampaignId) return err(c, 400, 'appUrl, payouts, developerAccountId, chainCampaignId required');
  if (typeof b.appUrl !== 'string' || typeof b.developerAccountId !== 'string' || typeof b.payouts !== 'object'
    || !(Number.isInteger(Number(b.chainCampaignId)) && Number(b.chainCampaignId) > 0)) {
    return err(c, 400, 'appUrl and developerAccountId must be text, payouts an object, chainCampaignId a whole number above 0');
  }
  const rr = campaignRail(b, TACHI_ON);
  if (rr.error) return err(c, rr.status, rr.error);
  try { await assertPublicUrl(b.appUrl); } catch (e) { return err(c, 400, `appUrl: ${e.message}`); }
  let budget = Number(b.budgetUsdc ?? 0); let endsAt = b.endsAt;
  if (!SKIP_CHAIN_CHECKS) {
    // The developer funds the escrow first; we trust the chain, not the request body. On Tachi the developer is
    // already an EVM address; on Hedera it is the account id, mapped to its EVM address.
    const [oc, devEvm] = await Promise.all([reads(rr.rail).onchainCampaign(b.chainCampaignId).catch(() => null),
      rr.rail === 'tachi' ? rr.developer : evmOf(b.developerAccountId).catch(() => null)]);
    if (!oc || oc.status !== 1) return err(c, 400, 'campaign is not active on-chain');
    if (!devEvm || oc.developer !== devEvm) return err(c, 403, 'on-chain campaign was funded by a different account');
    budget = oc.remaining / 1e6; endsAt = new Date(oc.endsAt * 1000).toISOString();
  }
  const bug = b.payouts.bug || {};
  if (!(bug.low >= 0 && bug.medium >= 0 && bug.high >= 0 && b.payouts.session >= 0)) return err(c, 400, 'payouts.session and payouts.bug.{low,medium,high} required');
  const id = newId('c');
  const devToken = crypto.randomBytes(24).toString('base64url');
  try {
    const r = await one(`INSERT INTO campaigns (id, chain_campaign_id, developer_account, app_url, test_account, payouts, budget_usdc, ends_at, dev_token_hash, rail)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [id, b.chainCampaignId, rr.developer, b.appUrl.replace(/\/$/, ''), b.testAccount ?? null, b.payouts, budget, endsAt, sha256(devToken), rr.rail]);
    return c.json({ ...campaignOut(r), devToken }, 201);
  } catch (e) {
    if (e.code === '23505') return err(c, 409, 'this on-chain campaign is already registered');
    throw e;
  }
});
app.get('/api/campaigns/:id/sessions', async (c) => c.json((await q(
  'SELECT id, campaign_id, tester_id, started_at, ended_at, event_count, verdict, review_reason, payout_tx FROM sessions WHERE campaign_id=$1 ORDER BY started_at DESC',
  [c.req.param('id')])).rows.map((s) => ({ id: s.id, campaignId: s.campaign_id, testerId: s.tester_id, startedAt: s.started_at,
  endedAt: s.ended_at ?? undefined, eventCount: s.event_count, verdict: s.verdict ?? undefined,
  reviewReason: s.review_reason ?? undefined, payoutTx: s.payout_tx ?? undefined }))));
app.get('/api/campaigns/:id/reports', async (c) => c.json((await q(
  `SELECT r.*, c.rail FROM reports r JOIN campaigns c ON c.id = r.campaign_id WHERE r.campaign_id=$1 ORDER BY r.created_at DESC`,
  [c.req.param('id')])).rows.map(reportOut)));

// ---------------------------------------------------------------- testers
app.post('/api/testers', async (c) => {
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  if (!b.hederaAccountId || !b.evmAddress) return err(c, 400, 'hederaAccountId and evmAddress required');
  if (typeof b.hederaAccountId !== 'string' || typeof b.evmAddress !== 'string') return err(c, 400, 'hederaAccountId and evmAddress must be text');
  const existing = await one('SELECT * FROM testers WHERE hedera_account_id=$1', [b.hederaAccountId]);
  if (existing) return c.json({ id: existing.id });
  if (!SKIP_CHAIN_CHECKS) {
    const evm = await evmOf(b.hederaAccountId).catch(() => null);
    if (!evm || evm !== b.evmAddress.toLowerCase()) return err(c, 400, 'evmAddress does not belong to hederaAccountId');
  }
  const id = newId('t');
  // testerKey is shown once, like devToken: it proves later calls come from whoever registered this tester.
  const testerKey = crypto.randomBytes(24).toString('base64url');
  await q('INSERT INTO testers (id, hedera_account_id, evm_address, github, key_hash) VALUES ($1,$2,$3,$4,$5)',
    [id, b.hederaAccountId, b.evmAddress.toLowerCase(), b.github ?? null, sha256(testerKey)]);
  return c.json({ id, testerKey }, 201);
});
app.get('/api/testers/:id', async (c) => {
  const t = await one('SELECT * FROM testers WHERE id=$1', [c.req.param('id')]);
  if (!t) return err(c, 404, 'not found');
  return c.json(await testerWithBond(t));
});
/** The tester object with tachiBonded read live from the Tachi escrow (null when the rail is off, no address, or the read fails). */
async function testerWithBond(t) {
  const bonded = TACHI_ON && t.tachi_address ? await reads('tachi').hasBond(t.tachi_address).catch(() => null) : null;
  return testerOut(t, bonded);
}
// The tester's EVM address on Tachi (where Tachi campaigns pay and check the bond). Same key check as session start.
app.put('/api/testers/:id/tachi-address', async (c) => {
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  const t = await one('SELECT * FROM testers WHERE id=$1', [c.req.param('id')]);
  if (!t) return err(c, 404, 'unknown tester id');
  if (t.key_hash && t.key_hash !== sha256(String(b.testerKey ?? ''))) return err(c, 403, 'testerKey missing or wrong for this tester');
  const bad = tachiAddressError(b);
  if (bad) return err(c, 400, bad);
  try {
    const r = await one('UPDATE testers SET tachi_address=$2 WHERE id=$1 RETURNING *', [t.id, b.tachiAddress.toLowerCase()]);
    return c.json(await testerWithBond(r));
  } catch (e) {
    if (e.code === '23505') return err(c, 409, 'this Tachi address is already used by another tester');
    throw e;
  }
});
// The tester's own reports across campaigns, newest first.
app.get('/api/testers/:id/reports', async (c) => {
  const t = await one('SELECT id FROM testers WHERE id=$1', [c.req.param('id')]);
  if (!t) return err(c, 404, 'not found');
  return c.json((await q(`SELECT r.*, c.app_url AS campaign_app_url, c.rail FROM reports r JOIN campaigns c ON c.id = r.campaign_id
    WHERE r.tester_id=$1 ORDER BY r.created_at DESC LIMIT $2`, [t.id, TESTER_REPORTS_LIMIT])).rows.map(testerReportOut));
});

// ---------------------------------------------------------------- tester sessions (called by the package)
app.post('/api/tester-sessions', async (c) => {
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  const campaign = await one("SELECT * FROM campaigns WHERE id=$1 AND status='FUNDED'", [b.campaignId]);
  if (!campaign) return err(c, 404, 'campaign not found or not active');
  const tester = await one('SELECT * FROM testers WHERE id=$1', [b.testerId]);
  if (!tester) return err(c, 404, 'unknown tester id');
  if (tester.key_hash && tester.key_hash !== sha256(String(b.testerKey ?? ''))) return err(c, 403, 'testerKey missing or wrong for this tester');
  if (tester.blocked_reason) return err(c, 403, `tester is blocked: ${tester.blocked_reason}`);
  const rail = campaign.rail ?? 'hedera';
  if (rail === 'tachi') {
    // Before the bot check, so a missing address or bond does not burn the tester's Turnstile token.
    const bonded = SKIP_CHAIN_CHECKS || !TACHI_ON || !tester.tachi_address ? null : await reads('tachi').hasBond(tester.tachi_address).catch(() => false);
    const no = tachiSessionRefusal({ tachiOn: TACHI_ON, tachiAddress: tester.tachi_address, bonded });
    if (no) return refusal(c, no);
  }
  if (!(await verifyTurnstile(b.turnstileToken))) return err(c, 403, 'bot check failed');
  if (b.botd?.bot === true) return err(c, 403, 'automation detected');
  if (new Date(campaign.ends_at) < new Date()) return err(c, 410, 'campaign has ended');
  if (!SKIP_CHAIN_CHECKS) {
    const oc = await reads(rail).onchainCampaign(campaign.chain_campaign_id).catch(() => null);
    if (!oc || oc.status !== 1) return err(c, 410, 'campaign has ended on-chain');
    if (oc.remaining < 50_000) return err(c, 410, 'campaign budget is used up');
  }
  if (rail === 'hedera' && !SKIP_CHAIN_CHECKS && !(await hasBond(tester.evm_address).catch(() => false))) {
    return err(c, 402, 'stake the 0.50 USDC tester bond in CampaignEscrow before testing');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const id = newId('s');
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600e3);
  if (b.handoff === true) {
    // qa-init's own site started this: no token leaves here. token_hash holds the hash of a value nobody keeps;
    // the app's tester page redeems the one-time pass for the real token.
    const pass = crypto.randomBytes(24).toString('base64url');
    const passExpiresAt = new Date(Date.now() + PASS_TTL_MS);
    await q(`INSERT INTO sessions (id, campaign_id, tester_id, token_hash, bot_checks, expires_at, pass_hash, pass_expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, campaign.id, tester.id, sha256(token), { botd: b.botd ?? null, turnstile: true }, expiresAt, sha256(pass), passExpiresAt]);
    return c.json({ sessionId: id, pass, passExpiresAt: passExpiresAt.toISOString(), appUrl: campaign.app_url }, 201);
  }
  await q('INSERT INTO sessions (id, campaign_id, tester_id, token_hash, bot_checks, expires_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [id, campaign.id, tester.id, sha256(token), { botd: b.botd ?? null, turnstile: true }, expiresAt]);
  return c.json({ sessionId: id, token, expiresAt: expiresAt.toISOString() }, 201);
});

// The tester package on the app's /tester page trades the one-time pass for the session token.
app.post('/api/tester-sessions/redeem', async (c) => {
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  if (typeof b.pass !== 'string' || !b.pass || typeof b.campaignId !== 'string') return err(c, 400, 'pass and campaignId required');
  const passHash = sha256(b.pass);
  const s = await one(`SELECT s.id, s.campaign_id, s.ended_at, s.expires_at, s.pass_expires_at, s.bot_checks, c.app_url
    FROM sessions s JOIN campaigns c ON c.id = s.campaign_id WHERE s.pass_hash=$1`, [passHash]);
  const no = passRefusal(s, { campaignId: b.campaignId });
  if (no) return refusal(c, no);
  if (!originMatches(c.req.header('origin'), s.app_url)) return refusal(c, ORIGIN_MISMATCH);
  const botChecks = { ...(s.bot_checks ?? {}), botd: b.botd ?? null };
  // Every UPDATE below claims the pass (pass_hash = the one sent), so of two racing redeems only one wins.
  if (b.botd?.bot === true) {
    await q(`UPDATE sessions SET ended_at=now(), pass_hash=NULL, pass_expires_at=NULL, bot_checks=$3
      WHERE id=$1 AND pass_hash=$2`, [s.id, passHash, botChecks]);
    return err(c, 403, 'automation detected');
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const r = await one(`UPDATE sessions SET token_hash=$3, pass_hash=NULL, pass_expires_at=NULL, bot_checks=$4
    WHERE id=$1 AND pass_hash=$2 AND ended_at IS NULL AND pass_expires_at > now() RETURNING expires_at`,
    [s.id, passHash, sha256(token), botChecks]);
  if (!r) return refusal(c, PASS_INVALID);
  return c.json({ sessionId: s.id, token, expiresAt: new Date(r.expires_at).toISOString() }, 201);
});

app.post('/api/tester-sessions/:id/events', async (c) => {
  const s = await sessionFromAuth(c, c.req.param('id'));
  if (!s) return err(c, 401, 'invalid or expired session');
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  const bad = eventBatchError(b);
  if (bad) return err(c, 400, bad);
  await q(`INSERT INTO session_events (session_id, seq, events, console_errors, failed_requests) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (session_id, seq) DO NOTHING`,
    [s.id, b.seq, JSON.stringify(b.events), JSON.stringify(capList(b.consoleErrors)), JSON.stringify(capList(b.failedRequests))]);
  await q('UPDATE sessions SET event_count = event_count + $2 WHERE id=$1', [s.id, b.events.length]);
  return c.body(null, 204);
});

app.post('/api/tester-sessions/:id/end', async (c) => {
  const s = await sessionFromAuth(c, c.req.param('id'));
  if (!s) return err(c, 401, 'invalid or expired session');
  await q('UPDATE sessions SET ended_at=now() WHERE id=$1', [s.id]);
  if (s.event_count >= MIN_EVENTS_FOR_SESSION_REVIEW) await enqueue('review_session', { sessionId: s.id });
  return c.body(null, 204);
});

app.post('/api/reports', async (c) => {
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  const s = await sessionFromAuth(c, b.sessionId);
  if (!s) return err(c, 401, 'invalid or expired session');
  const bad = reportInputError(b);
  if (bad) return err(c, 400, bad);
  if (!s.event_count) return err(c, 409, NO_EVENTS);
  const tester = await one('SELECT evm_address, tachi_address, blocked_reason FROM testers WHERE id=$1', [s.tester_id]);
  if (tester.blocked_reason) return err(c, 403, `tester is blocked: ${tester.blocked_reason}`);
  const { rail } = await one("SELECT coalesce(rail, 'hedera') AS rail FROM campaigns WHERE id=$1", [s.campaign_id]);
  const addr = testerAddr(rail, tester);
  if (!SKIP_CHAIN_CHECKS && !(addr && await reads(rail).hasBond(addr).catch(() => false))) return err(c, 402, 'tester bond is empty');
  // The session row is locked while counting, so parallel posts cannot get past the cap. The job is queued in the
  // same transaction: a report exists only with its job.
  const out = await withTx(async (db) => {
    const sess = (await db.query('SELECT event_count FROM sessions WHERE id=$1 FOR UPDATE', [s.id])).rows[0];
    if (!sess?.event_count) return { status: 409, error: NO_EVENTS };
    const { n } = (await db.query('SELECT count(*)::int AS n FROM reports WHERE session_id=$1', [s.id])).rows[0];
    if (n >= MAX_REPORTS_PER_SESSION) return { status: 429, error: `at most ${MAX_REPORTS_PER_SESSION} reports per session` };
    const id = newId('r');
    await db.query(`INSERT INTO reports (id, session_id, campaign_id, tester_id, title, expected, actual, at_ts)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, s.id, s.campaign_id, s.tester_id, b.title, b.expected ?? '', b.actual, b.atTimestamp ?? Date.now()]);
    await db.query('INSERT INTO jobs (kind, payload) VALUES ($1, $2)', ['verify_report', { reportId: id }]);
    return { id };
  });
  if (out.error) return err(c, out.status, out.error);
  return c.json({ reportId: out.id }, 201);
});

// ---------------------------------------------------------------- developer review
app.get('/api/reports/:id/screenshot', async (c) => {
  const r = await one('SELECT screenshot FROM reports WHERE id=$1', [c.req.param('id')]);
  if (!r?.screenshot) return err(c, 404, 'no screenshot');
  return c.body(Buffer.from(r.screenshot, 'base64'), 200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
});
// INCONCLUSIVE reports the agent checked wait for the developer: pay (with a severity) or reject (slashes the bond).
// Reports it never checked, and reports of a campaign no longer active on-chain, are refused: nothing is queued.
app.post('/api/reports/:id/review', async (c) => {
  const r = await one('SELECT * FROM reports WHERE id=$1', [c.req.param('id')]);
  if (!r) return err(c, 404, 'not found');
  const campaign = await devCampaign(c, r.campaign_id);
  if (!campaign) return err(c, 401, 'x-dev-token for this campaign required');
  const no = reviewRefusal(r);
  if (no) return err(c, no.status, no.error);
  const b = await jsonBody(c);
  if (!b) return err(c, 400, BAD_JSON);
  if (!['REPRODUCED', 'NOT_REPRODUCED'].includes(b.decision)) return err(c, 400, 'decision must be REPRODUCED or NOT_REPRODUCED');
  if (b.decision === 'REPRODUCED' && !['low', 'medium', 'high'].includes(b.severity)) return err(c, 400, 'severity required');
  if (!SKIP_CHAIN_CHECKS) {
    const off = chainRefusal(await reads(campaign.rail ?? 'hedera').onchainCampaign(campaign.chain_campaign_id).catch(() => null));
    if (off) return err(c, off.status, off.error);
  }
  // Conditional, so two clicks racing past the checks above still queue one decision.
  const claimed = await one(`UPDATE reports SET reviewed_by='developer'
    WHERE id=$1 AND verdict='INCONCLUSIVE' AND reviewed_by IS DISTINCT FROM 'developer' RETURNING id`, [r.id]);
  if (!claimed) return err(c, 409, REVIEW_ERRORS.notReviewable);
  await enqueue('review_decision', { reportId: r.id, decision: b.decision, severity: b.severity ?? null, note: String(b.note ?? '').slice(0, 300) });
  return c.json({ queued: true }, 202);
});

// ---------------------------------------------------------------- ledger
app.get('/api/ledger', async (c) => c.json((await q('SELECT * FROM ledger ORDER BY at DESC LIMIT 500')).rows.map((l) => ({
  at: l.at, kind: l.kind, amountUsd: Number(l.amount_usd), txId: l.tx_id ?? undefined, hcsSeq: l.hcs_seq ?? undefined, note: l.note ?? undefined,
}))));

// The agent's profit and loss: revenue (fees + slashes) minus what it spends (LLM, gas, compute, inputs bought over x402).
app.get('/api/agent/pnl', async (c) => {
  const rows = (await q('SELECT kind, sum(amount_usd)::float AS usd, count(*)::int AS n FROM ledger GROUP BY kind')).rows;
  const by = Object.fromEntries(rows.map((r) => [r.kind, r]));
  const revenue = (by.FEE?.usd ?? 0) + (by.SLASH?.usd ?? 0);
  const costs = -((by.LLM_COST?.usd ?? 0) + (by.GAS_COST?.usd ?? 0) + (by.COMPUTE_COST?.usd ?? 0) + (by.INPUT_COST?.usd ?? 0));
  const reports = (await one("SELECT count(*)::int AS n FROM reports WHERE verdict <> 'PENDING'")).n;
  return c.json({ revenueUsd: +revenue.toFixed(6), costsUsd: +costs.toFixed(6), profitUsd: +(revenue - costs).toFixed(6),
    paidToTestersUsd: +(by.PAYOUT?.usd ?? 0).toFixed(6), reportsVerified: reports, byKind: by });
});

// ---------------------------------------------------------------- start
for (const f of ['001_init.sql', '002_harden.sql', '003_tester_keys.sql', '004_report_money.sql', '005_rail.sql', '006_session_pass.sql']) await migrate(await readFile(new URL(`../sql/${f}`, import.meta.url), 'utf8'));
const port = Number(process.env.API_PORT || 18790);
// Loopback by default: a reverse proxy (Caddy) is the only public door. Set API_HOST=0.0.0.0 to expose it directly.
const hostname = process.env.API_HOST || '127.0.0.1';
serve({ fetch: app.fetch, port, hostname });
console.log(`qa-init API on ${hostname}:${port}`);
