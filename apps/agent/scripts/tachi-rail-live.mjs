// Live check of the Tachi rail through the normal pipeline (testnet stack): registers a campaign that was funded
// on Tachi Signet with the CLI, points a tester at its Tachi address, files one real bug and one fake report through
// the public API, and waits for the agent to settle both on Tachi.
//   CHAIN_CAMPAIGN_ID=3 DEVELOPER=0x.. TESTER_TACHI=0x.. node scripts/tachi-rail-live.mjs
// Reuses a tester from data/demo-campaign-testnet.json (TESTER_INDEX, default 3) and keeps the campaign's developer
// key in data/tachi-rail-live.json (never printed).
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const API = (process.env.API_URL || 'http://127.0.0.1:18790').replace(/\/$/, '');
const APP = (process.env.APP_URL || 'https://shop.35-154-253-246.sslip.io').replace(/\/$/, '');
const STATE = new URL('../../../data/tachi-rail-live.json', import.meta.url);
const DEMO = new URL('../../../data/demo-campaign-testnet.json', import.meta.url);
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
const api = async (method, path, body, headers = {}) => {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const must = async (p) => { const r = await p; if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const until = async (pred, label, tries = 80, ms = 5000) => {
  for (let i = 0; i < tries; i++) { const v = await pred().catch(() => null); if (v) return v; await sleep(ms); }
  throw new Error(`timed out waiting for ${label}`);
};

const state = await readFile(STATE, 'utf8').then(JSON.parse).catch(() => ({}));
const demo = JSON.parse(await readFile(DEMO, 'utf8'));
const tester = demo.testers[Number(process.env.TESTER_INDEX ?? 3)];
const { testerId, testerKey } = tester;

const agent = await must(api('GET', '/api/agent'));
const tachi = (agent.rails ?? []).find((r) => r.id === 'tachi');
check('the API lists the Tachi rail', !!tachi, tachi?.escrow);
if (!tachi) process.exit(1);

// 1. register the Tachi-funded campaign (once)
if (!state.campaignId) {
  const c = await must(api('POST', '/api/campaigns', { rail: 'tachi', chainCampaignId: Number(process.env.CHAIN_CAMPAIGN_ID), developerAccountId: process.env.DEVELOPER,
    appUrl: APP, payouts: { session: 0, bug: { low: 1, medium: 2, high: 3 } } }));
  state.campaignId = c.id; state.devToken = c.devToken; state.chainCampaignId = Number(process.env.CHAIN_CAMPAIGN_ID);
  await writeFile(STATE, JSON.stringify(state, null, 2), { mode: 0o600 });
}
const campaign = await must(api('GET', `/api/campaigns/${state.campaignId}`));
check('campaign registered on the tachi rail', campaign.rail === 'tachi', `${campaign.id}, chain #${campaign.chainCampaignId}, budget ${campaign.budgetUsdc}`);

// 2. the tester's Tachi address and bond
await must(api('PUT', `/api/testers/${testerId}/tachi-address`, { testerKey, tachiAddress: process.env.TESTER_TACHI }));
const t = await must(api('GET', `/api/testers/${testerId}`));
check('tester has a Tachi address and a bond on Tachi', t.tachiAddress === process.env.TESTER_TACHI.toLowerCase() && t.tachiBonded === true, `${t.tachiAddress}, bonded ${t.tachiBonded}`);
if (t.tachiBonded !== true) { console.log('stake first: qa-init-tachi stake --role tester --yes'); process.exit(1); }

// 3. two reports through the public API, recorded in a real browser
const browser = await chromium.launch();
const file = async (title, actual, expected, steps) => {
  const s = await must(api('POST', '/api/tester-sessions', { campaignId: state.campaignId, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } }));
  const auth = { authorization: `Bearer ${s.token}` };
  const p = await browser.newPage();
  const consoleErrors = []; p.on('pageerror', (e) => consoleErrors.push(String(e.message)));
  await p.goto(APP + '/');
  await p.addScriptTag({ content: rrwebSrc });
  await p.evaluate(() => { window.__ev = []; rrweb.record({ emit: (e) => window.__ev.push(e) }); });
  await steps(p);
  const events = await p.evaluate(() => window.__ev); await p.close();
  for (let i = 0, seq = 0; i < events.length; i += 200, seq++) await must(api('POST', `/api/tester-sessions/${s.sessionId}/events`, { seq, events: events.slice(i, i + 200), consoleErrors: seq === 0 ? consoleErrors : [], failedRequests: [] }, auth));
  const r = await must(api('POST', '/api/reports', { sessionId: s.sessionId, title, expected, actual, atTimestamp: Date.now() }, auth));
  await must(api('POST', `/api/tester-sessions/${s.sessionId}/end`, {}, auth));
  return r.reportId;
};
const report = async (id) => (await must(api('GET', `/api/campaigns/${state.campaignId}/reports`))).find((r) => r.id === id);
const settled = (id) => until(async () => { const r = await report(id); return r && r.verdict !== 'PENDING' && r; }, `verdict for ${id}`);
const link = (tx) => (tx ? `${tachi.explorer}/tx/${String(tx).replace(/^0x/, '')}` : 'no payout tx');
const isTachiTx = (tx) => /^(0x)?[0-9a-fA-F]{64}$/.test(String(tx ?? ''));

try {
  const real = await file('Checkout breaks with a coupon and 3 items', 'Clicking Checkout shows no total and the page throws an error', 'Total is shown with the discount applied',
    async (p) => { for (const sel of ['#add', '#add-holo', '#add']) { await p.click(sel); await p.waitForTimeout(250); } await p.fill('#coupon', 'WELCOME5'); await p.waitForTimeout(400); await p.click('#checkout'); await p.waitForTimeout(500); });
  const rReal = await settled(real);
  check('real bug: REPRODUCED and paid on Tachi', rReal.verdict === 'REPRODUCED' && isTachiTx(rReal.payoutTx) && Number(rReal.paidUsdc) > 0,
    `${rReal.verdict} ${rReal.severity ?? ''}, paid ${rReal.paidUsdc}, ${link(rReal.payoutTx)}${rReal.moneyError ? `, money error: ${rReal.moneyError}` : ''}`);
  check('the verdict is on the Hedera topic too', Number(rReal.hcsSeq) > 0, `verdict topic message ${rReal.hcsSeq}`);

  const fake = await file('Add to cart does nothing', 'I clicked Add to cart and the total stayed at $0', 'The cart total goes up',
    async (p) => { await p.click('#add'); await p.waitForTimeout(300); await p.click('#add-holo'); await p.waitForTimeout(500); });
  const rFake = await settled(fake);
  check('fake report: NOT_REPRODUCED, nothing paid', rFake.verdict === 'NOT_REPRODUCED' && !Number(rFake.paidUsdc), `${rFake.verdict}${rFake.moneyError ? `, money error: ${rFake.moneyError}` : ''}`);
  const after = await must(api('GET', `/api/campaigns/${state.campaignId}`));
  check('the campaign books moved', Number(after.spentUsdc) > 0, `spent ${after.spentUsdc} of ${after.budgetUsdc}`);
  console.log(`campaign ${state.campaignId} | reports ${real} ${fake}`);
} finally { await browser.close(); }
console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
