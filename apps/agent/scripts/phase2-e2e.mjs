// Phase 2 check (testnet by default, mainnet with HEDERA_NETWORK=mainnet + E2E_ALLOW_MAINNET=1):
// guards (wrong funder, unbonded tester), real bug paid, fake report slashed, duplicate not paid,
// developer review of an INCONCLUSIVE report, participation reward for a genuine session, P&L.
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@qa-init/hedera';
import { NETWORK, OPERATOR_ID, makeClient, exec, approveToken, tokenBalance, mirror, sleep, ContractFunctionParameters, Hbar } from '@qa-init/hedera';
import { q } from '@qa-init/db';
import { serve } from '../../../examples/demo-shop/server.mjs';
import { dep, campaignCount, bondOf } from '../src/chain.mjs';

if (NETWORK === 'mainnet' && process.env.E2E_ALLOW_MAINNET !== '1') throw new Error('set E2E_ALLOW_MAINNET=1 to spend real USDC');
const API = process.env.API_URL || 'http://127.0.0.1:18790';
// APP_URL: a publicly hosted copy of the demo shop, for runs against a deployed agent (which refuses 127.0.0.1).
const APP = (process.env.APP_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');
const BUDGET = Number(process.env.E2E_BUDGET_MICRO || 10_000_000);
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const operator = makeClient();
const token = TokenId.fromString(dep.usdcTokenId);
const checks = [];
const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
async function api(method, path, body, headers = {}) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const must = async (p) => { const r = await p; if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };

async function newAccount(usdc) {
  const key = PrivateKey.generateECDSA();
  const id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(NETWORK === 'mainnet' ? 3 : 15))
    .setMaxAutomaticTokenAssociations(-1).execute(operator)).getReceipt(operator)).accountId;
  await (await new TransferTransaction().addTokenTransfer(token, AccountId.fromString(OPERATOR_ID), -usdc).addTokenTransfer(token, id, usdc)
    .execute(operator)).getReceipt(operator);
  return { id: id.toString(), key, evm: '0x' + key.publicKey.toEvmAddress(), client: makeClient(id.toString(), key) };
}

async function session(browser, campaignId, testerId, actions, report) {
  const s = await must(api('POST', '/api/tester-sessions', { campaignId, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } }));
  const auth = { authorization: `Bearer ${s.token}` };
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e.message)));
  await page.goto(APP + '/');
  await page.addScriptTag({ content: rrwebSrc });
  await page.evaluate(() => { window.__ev = []; rrweb.record({ emit: (e) => window.__ev.push(e) }); });
  await actions(page);
  const events = await page.evaluate(() => window.__ev);
  await page.close();
  for (let i = 0, seq = 0; i < events.length; i += 200, seq++) {
    await must(api('POST', `/api/tester-sessions/${s.sessionId}/events`, { seq, events: events.slice(i, i + 200), consoleErrors: seq === 0 ? consoleErrors : [], failedRequests: [] }, auth));
  }
  const r = report ? await must(api('POST', '/api/reports', { sessionId: s.sessionId, ...report, atTimestamp: Date.now() }, auth)) : null;
  await must(api('POST', `/api/tester-sessions/${s.sessionId}/end`, {}, auth));
  return { sessionId: s.sessionId, reportId: r?.reportId, events: events.length };
}
const settle = async (pred, label, tries = 60) => {
  for (let i = 0; i < tries; i++) { const v = await pred(); if (v) return v; await sleep(5000); }
  throw new Error(`timed out waiting for ${label}`);
};
const reportById = async (cid, id) => (await must(api('GET', `/api/campaigns/${cid}/reports`))).find((r) => r.id === id);

// ---------------------------------------------------------------- setup
const dev = await newAccount(BUDGET);
const tester = await newAccount(1_000_000);
console.log(`${NETWORK}: developer ${dev.id}, tester ${tester.id}`);
await sleep(4000);
await approveToken(dev.client, token, dev.id, dep.escrowContractId, BUDGET);
const created = await exec(dev.client, dep.escrowContractId, 'createCampaign', new ContractFunctionParameters().addUint256(BUDGET).addUint64(3600), 2_000_000);
check('developer funds campaign on-chain', created.status === 'SUCCESS', created.txId);
await sleep(4000);
const chainCampaignId = await campaignCount();
const payouts = { session: 0.25, bug: { low: 1, medium: 2, high: 3 } };
const body = { appUrl: APP + '/', chainCampaignId, payouts };

const wrong = await api('POST', '/api/campaigns', { ...body, developerAccountId: tester.id });
check('API refuses a campaign claimed by someone who did not fund it', wrong.status === 403, wrong.status);
const campaign = await must(api('POST', '/api/campaigns', { ...body, developerAccountId: dev.id }));
check('API reads budget from the chain', campaign.budgetUsdc === BUDGET / 1e6 && !!campaign.devToken, `${campaign.budgetUsdc} USDC, chain #${chainCampaignId}`);
const devAuth = { 'x-dev-token': campaign.devToken };
const { id: testerId, testerKey } = await must(api('POST', '/api/testers', { hederaAccountId: tester.id, evmAddress: tester.evm, github: 'sim-tester' }));
const noKey = await api('POST', '/api/tester-sessions', { campaignId: campaign.id, testerId, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } });
check('a session without the testerKey is refused', noKey.status === 403, noKey.status);
const unbonded = await api('POST', '/api/tester-sessions', { campaignId: campaign.id, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } });
check('unbonded tester cannot start a session', unbonded.status === 402, unbonded.status);
await approveToken(tester.client, token, tester.id, dep.escrowContractId, 500_000);
const bonded = await exec(tester.client, dep.escrowContractId, 'stakeBond', new ContractFunctionParameters().addUint256(500_000));
check('tester stakes 0.50 bond', bonded.status === 'SUCCESS', bonded.txId);
await sleep(4000);

// ---------------------------------------------------------------- sessions
const server = process.env.APP_URL ? null : await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const w = (p, ms = 250) => p.waitForTimeout(ms);
const bugSteps = async (p) => {
  await p.click('#add'); await w(p); await p.click('#add-holo'); await w(p); await p.click('#add'); await w(p);
  await p.fill('#coupon', 'WELCOME5'); await w(p, 400); await p.click('#checkout'); await w(p, 500);
};
const real = await session(browser, campaign.id, testerId, bugSteps, { title: 'Checkout breaks with a coupon and 3 items',
  expected: 'Total is shown with the discount applied', actual: 'Clicking Checkout shows no total and the page throws an error' });
const fake = await session(browser, campaign.id, testerId, async (p) => { await p.click('#add'); await w(p); await p.click('#add-skin'); await w(p); await p.click('#checkout'); await w(p, 500); },
  { title: 'Add to cart does nothing', expected: 'Item count goes up', actual: 'Clicking Add to cart leaves Items at 0 and the total is $0' });
const rReal = await settle(async () => { const r = await reportById(campaign.id, real.reportId); return r?.verdict !== 'PENDING' && r; }, 'real verdict');
check('real bug REPRODUCED and paid', rReal.verdict === 'REPRODUCED' && !!rReal.payoutTx, `${rReal.severity}: ${rReal.reason}`);
check('agent kept a screenshot as evidence', !!rReal.screenshotUrl, rReal.screenshotUrl);
const dup = await session(browser, campaign.id, testerId, bugSteps, { title: 'Discount code crashes checkout',
  expected: 'Discounted total', actual: 'With code WELCOME5 and three stickers in the cart, pressing Checkout gives a blank total and a TypeError' });
// A genuine ~70s exploration session for the participation reward
const explore = await session(browser, campaign.id, testerId, async (p) => {
  const acts = [
    () => p.fill('#search', 'holo'), () => p.fill('#search', ''), () => p.click('#add-holo'), () => p.click('#add-skin'),
    () => p.click('#nav-about'), () => p.click('#nav-news'), () => p.fill('#email', 'not-an-email'), () => p.click('#subscribe'),
    () => p.fill('#email', 'tester@example.com'), () => p.click('#subscribe'), () => p.click('#nav-shop'), () => p.fill('#coupon', 'SAVE10'),
    () => p.click('#checkout'), () => p.click('#clear'), () => p.click('#add'), () => p.click('#checkout'),
  ];
  for (const a of acts) { await a(); await w(p, 4500); }
});
await browser.close(); server?.close();

const rFake = await settle(async () => { const r = await reportById(campaign.id, fake.reportId); return r?.verdict !== 'PENDING' && r; }, 'fake verdict');
check('fake report NOT_REPRODUCED', rFake.verdict === 'NOT_REPRODUCED', rFake.reason);
const rDup = await settle(async () => { const r = await reportById(campaign.id, dup.reportId); return r?.verdict !== 'PENDING' && r; }, 'duplicate verdict');
check('same bug reported again is DUPLICATE, not paid', rDup.verdict === 'DUPLICATE' && !rDup.payoutTx, rDup.reason);
const sExplore = await settle(async () => (await must(api('GET', `/api/campaigns/${campaign.id}/sessions`))).find((s) => s.id === explore.sessionId && s.verdict), 'session review');
check('genuine exploration session earns the participation reward', sExplore.verdict === 'ACCEPTED' && !!sExplore.payoutTx, sExplore.reviewReason);

// ---------------------------------------------------------------- developer review (forces an INCONCLUSIVE report to test the path)
await q("UPDATE reports SET verdict='INCONCLUSIVE', reviewed_by=NULL, duplicate_of=NULL WHERE id=$1", [dup.reportId]);
const noAuth = await api('POST', `/api/reports/${dup.reportId}/review`, { decision: 'REPRODUCED', severity: 'low' });
check('review needs the developer token', noAuth.status === 401, noAuth.status);
await must(api('POST', `/api/reports/${dup.reportId}/review`, { decision: 'REPRODUCED', severity: 'low', note: 'confirmed on staging' }, devAuth));
const rRev = await settle(async () => { const r = await reportById(campaign.id, dup.reportId); return r?.verdict === 'REPRODUCED' && r; }, 'developer review');
check('developer review pays the tester', !!rRev.payoutTx && rRev.reviewedBy === 'developer', rRev.reason);

// ---------------------------------------------------------------- money + record
await sleep(6000);
const expectWallet = 500_000 + Math.round((payouts.bug[rReal.severity] + payouts.session + payouts.bug.low) * 1e6);
const wallet = await tokenBalance(tester.id, dep.usdcTokenId);
check('tester wallet = bond change + bug + session + reviewed bug', wallet === expectWallet, `${wallet / 1e6} USDC (expected ${expectWallet / 1e6})`);
check('bond slashed once', (await bondOf(tester.evm)) === 400_000);
// The agent stores the verdict first and the HCS sequence number after publishing, so read the report again.
const hcsSeq = (await reportById(campaign.id, rReal.id)).hcsSeq;
const hcs = await mirror(`/topics/${dep.verdictsTopicId}/messages/${hcsSeq}`);
check('verdicts are on HCS', JSON.parse(Buffer.from(hcs.message, 'base64').toString()).reportId === rReal.id, `${dep.verdictsTopicId} #${hcsSeq}`);
check('report carries what was really paid and charged', rReal.paidUsdc === payouts.bug[rReal.severity] && rReal.feeChargedUsdc === 0.05, `paid ${rReal.paidUsdc}, fee ${rReal.feeChargedUsdc}`);
const pnl = await must(api('GET', '/api/agent/pnl'));
check('agent books revenue and real costs', pnl.revenueUsd > 0 && pnl.costsUsd > 0, `revenue $${pnl.revenueUsd}, costs $${pnl.costsUsd}, profit $${pnl.profitUsd}`);
console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
