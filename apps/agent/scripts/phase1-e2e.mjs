// Phase 1 exit check on testnet, end to end through the API and the agent worker:
// developer funds a campaign -> tester (bonded) records two sessions on the demo shop ->
// one real bug report, one fake report -> agent reproduces / rejects -> tester paid / slashed -> verdicts on HCS.
// Needs: API running (API_URL), agent worker running, Postgres. Testnet only.
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@qa-init/hedera';
import { NETWORK, makeClient, exec, approveToken, tokenBalance, mirror, sleep, ContractFunctionParameters, Hbar } from '@qa-init/hedera';
import { serve } from '../../../examples/demo-shop/server.mjs';
import { dep, campaignCount, view } from '../src/chain.mjs';

if (NETWORK !== 'testnet') throw new Error('e2e runs on testnet only');
const API = process.env.API_URL || 'http://127.0.0.1:18790';
const APP = 'http://127.0.0.1:4173';
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const operator = makeClient();
const operatorId = AccountId.fromString(process.env.HEDERA_OPERATOR_ID);
const token = TokenId.fromString(dep.usdcTokenId);
const checks = [];
const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
const api = async (method, path, body, token) => {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
};

async function newAccount(usdc) {
  const key = PrivateKey.generateECDSA();
  const id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(15))
    .setMaxAutomaticTokenAssociations(-1).execute(operator)).getReceipt(operator)).accountId;
  await (await new TransferTransaction().addTokenTransfer(token, operatorId, -usdc).addTokenTransfer(token, id, usdc).execute(operator)).getReceipt(operator);
  return { id: id.toString(), key, evm: '0x' + key.publicKey.toEvmAddress(), client: makeClient(id.toString(), key) };
}

// A tester session recorded the way the qa-init package does it: rrweb on the page, batches to the API.
async function testerSession(browser, campaignId, testerId, actions, report) {
  const s = await api('POST', '/api/tester-sessions', { campaignId, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } });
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
    await api('POST', `/api/tester-sessions/${s.sessionId}/events`, { seq, events: events.slice(i, i + 200), consoleErrors: seq === 0 ? consoleErrors : [], failedRequests: [] }, s.token);
  }
  const r = await api('POST', '/api/reports', { sessionId: s.sessionId, ...report, atTimestamp: Date.now() }, s.token);
  await api('POST', `/api/tester-sessions/${s.sessionId}/end`, {}, s.token);
  return { reportId: r.reportId, events: events.length, consoleErrors };
}

// ---------------------------------------------------------------- 1. accounts + on-chain campaign
const dev = await newAccount(10_000_000);
const tester = await newAccount(1_000_000);
console.log('developer', dev.id, 'tester', tester.id);
await sleep(4000);
await approveToken(dev.client, token, dev.id, dep.escrowContractId, 10_000_000);
const created = await exec(dev.client, dep.escrowContractId, 'createCampaign',
  new ContractFunctionParameters().addUint256(10_000_000).addUint64(3600), 2_000_000);
check('developer funds 10 USDC campaign on-chain', created.status === 'SUCCESS', created.txId);
await sleep(4000);
const chainCampaignId = await campaignCount();
await approveToken(tester.client, token, tester.id, dep.escrowContractId, 500_000);
const bonded = await exec(tester.client, dep.escrowContractId, 'stakeBond', new ContractFunctionParameters().addUint256(500_000));
check('tester stakes 0.50 bond', bonded.status === 'SUCCESS', bonded.txId);

// ---------------------------------------------------------------- 2. API: campaign + tester
const payouts = { session: 0.25, bug: { low: 1, medium: 2, high: 3 } };
const campaign = await api('POST', '/api/campaigns', { appUrl: APP + '/', developerAccountId: dev.id, chainCampaignId, budgetUsdc: 10, payouts,
  endsAt: new Date(Date.now() + 3600e3).toISOString() });
const { id: testerId, testerKey } = await api('POST', '/api/testers', { hederaAccountId: tester.id, evmAddress: tester.evm, github: 'sim-tester' });
check('campaign + tester registered in API', !!campaign.id && !!testerId, `${campaign.id} chain #${chainCampaignId}`);

// ---------------------------------------------------------------- 3. two tester sessions
const server = await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const pause = (p, ms) => p.waitForTimeout(ms);
const real = await testerSession(browser, campaign.id, testerId, async (p) => {
  await p.fill('#coupon', 'WELCOME5'); await pause(p, 300);
  for (let i = 0; i < 3; i++) { await p.click('#add'); await pause(p, 200); }
  await p.click('#checkout'); await pause(p, 400);
}, { title: 'Checkout breaks with a coupon and 3 items', expected: 'Total is shown with the discount applied',
  actual: 'Clicking Checkout shows no total at all and the page throws an error' });
const fake = await testerSession(browser, campaign.id, testerId, async (p) => {
  await p.click('#add'); await pause(p, 200); await p.click('#add'); await pause(p, 200);
  await p.click('#checkout'); await pause(p, 400);
}, { title: 'Add to cart does nothing', expected: 'Item count goes up', actual: 'Clicking Add to cart leaves Items at 0 and checkout total is $0' });
await browser.close();
check('real-bug session recorded + reported', !!real.reportId, `${real.events} events, tester errors ${JSON.stringify(real.consoleErrors)}`);
check('fake report session recorded + reported', !!fake.reportId, `${fake.events} events`);

// ---------------------------------------------------------------- 4. wait for the agent
const bal0 = await tokenBalance(tester.id, dep.usdcTokenId);
let reports = [];
for (let i = 0; i < 60; i++) {
  reports = await api('GET', `/api/campaigns/${campaign.id}/reports`);
  if (reports.length === 2 && reports.every((r) => r.verdict !== 'PENDING')) break;
  await sleep(5000);
}
server.close();
const rReal = reports.find((r) => r.id === real.reportId);
const rFake = reports.find((r) => r.id === fake.reportId);
check('agent REPRODUCED the real bug', rReal?.verdict === 'REPRODUCED', `${rReal?.verdict} ${rReal?.severity ?? ''}: ${rReal?.reason}`);
check('agent rejected the fake report', rFake?.verdict === 'NOT_REPRODUCED', `${rFake?.verdict}: ${rFake?.reason}`);

// ---------------------------------------------------------------- 5. money + public record
await sleep(6000);
const bal1 = await tokenBalance(tester.id, dep.usdcTokenId);
const expected = Math.round((payouts.bug[rReal?.severity] ?? 0) * 1e6);
check('tester paid from escrow for the verified bug', bal1 - 500_000 === expected, `wallet ${bal1 / 1e6} USDC (0.50 kept + ${expected / 1e6} paid)`);
const bond = Number((await view('bonds', [tester.evm]))[0]);
check('tester bond slashed for the fake report', bond === 400_000, `bond ${bond / 1e6} USDC`);
for (const r of [rReal, rFake]) {
  const m = await mirror(`/topics/${dep.verdictsTopicId}/messages/${r?.hcsSeq}`).catch(() => null);
  const msg = m ? JSON.parse(Buffer.from(m.message, 'base64').toString()) : null;
  check(`verdict for ${r?.id} is on HCS`, msg?.reportId === r?.id && msg?.verdict === r?.verdict, `topic ${dep.verdictsTopicId} #${r?.hcsSeq}`);
}
console.log(`\nHashScan: https://hashscan.io/testnet/topic/${dep.verdictsTopicId}`);
console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
