// Failure paths on testnet, full stack (API + chain), running the agent's own runJob in-process.
// Stop the background agent first so it doesn't claim these jobs.
//  F1 model down          -> INCONCLUSIVE, no fee charged, nothing on-chain
//  F2 report fee fails     -> verdict still recorded + on HCS, money error flagged
//  F3 payout fails         -> REPRODUCED on HCS, no payout, money error flagged, tester not paid
//  F4 low budget           -> payout capped to what the escrow holds
//  F5 budget used up       -> queued report skipped with no fee; new sessions refused (410)
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@qa-init/hedera';
import { NETWORK, OPERATOR_ID, makeClient, exec, approveToken, tokenBalance, sleep, ContractFunctionParameters, Hbar } from '@qa-init/hedera';
import { one } from '@qa-init/db';
import { serve } from '../../../examples/demo-shop/server.mjs';
import { dep, campaignCount, onchainCampaign } from '../src/chain.mjs';
import { runJob } from '../src/worker.mjs';

if (NETWORK !== 'testnet') throw new Error('testnet only');
const API = process.env.API_URL || 'http://127.0.0.1:18790';
const APP = 'http://127.0.0.1:4173/';
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const operator = makeClient();
const token = TokenId.fromString(dep.usdcTokenId);
const checks = [];
const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
async function api(method, path, body, headers = {}) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); return { status: res.status, body: t ? JSON.parse(t) : null };
}
const must = async (p) => { const r = await p; if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
async function newAccount(usdc) {
  const key = PrivateKey.generateECDSA();
  const id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(30))
    .setMaxAutomaticTokenAssociations(-1).execute(operator)).getReceipt(operator)).accountId;
  await (await new TransferTransaction().addTokenTransfer(token, AccountId.fromString(OPERATOR_ID), -usdc).addTokenTransfer(token, id, usdc).execute(operator)).getReceipt(operator);
  return { id: id.toString(), evm: '0x' + key.publicKey.toEvmAddress(), client: makeClient(id.toString(), key) };
}
async function fundCampaign(dev, micro) {
  await approveToken(dev.client, token, dev.id, dep.escrowContractId, micro);
  const r = await exec(dev.client, dep.escrowContractId, 'createCampaign', new ContractFunctionParameters().addUint256(micro).addUint64(3600), 2_000_000);
  if (r.status !== 'SUCCESS') throw new Error('fund failed');
  await sleep(4000);
  const chainCampaignId = await campaignCount();
  return must(api('POST', '/api/campaigns', { appUrl: APP, developerAccountId: dev.id, chainCampaignId, payouts: { session: 0, bug: { low: 1, medium: 2, high: 3 } } }));
}
// The recorded crash session, posted into a fresh tester session, then reported.
async function report(campaignId, testerId, rec) {
  const s = await api('POST', '/api/tester-sessions', { campaignId, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } });
  if (s.status >= 400) return { refused: s.status };
  const auth = { authorization: `Bearer ${s.body.token}` };
  await must(api('POST', `/api/tester-sessions/${s.body.sessionId}/events`, { seq: 0, events: rec.events, consoleErrors: rec.consoleErrors, failedRequests: [] }, auth));
  const r = await must(api('POST', '/api/reports', { sessionId: s.body.sessionId, title: 'Checkout breaks with a coupon and 3 items',
    expected: 'Discounted total', actual: 'Checkout shows no total and throws an error', atTimestamp: Date.now() }, auth));
  return { reportId: r.reportId };
}
// Claim exactly this report's job (other queued jobs must not interfere).
async function runFor(browser, reportId, fault) {
  const job = await one(`UPDATE jobs SET status='running', attempts=attempts+1, updated_at=now()
    WHERE id = (SELECT id FROM jobs WHERE status='queued' AND kind='verify_report' AND payload->>'reportId'=$1 LIMIT 1) RETURNING *`, [reportId]);
  if (!job) throw new Error(`no queued job for ${reportId}`);
  if (fault) process.env.FAULT_INJECT = fault; else delete process.env.FAULT_INJECT;
  await runJob(browser, job);
  delete process.env.FAULT_INJECT;
}
const row = (id) => one('SELECT verdict, reason, payout_tx, money_error, hcs_seq FROM reports WHERE id=$1', [id]);
const remaining = async (cid) => (await onchainCampaign(cid)).remaining;

// ---------------------------------------------------------------- setup
const dev = await newAccount(12_000_000);
const tester = await newAccount(1_000_000);
await sleep(4000);
const { testerKey } = await must(api('POST', '/api/testers', { hederaAccountId: tester.id, evmAddress: tester.evm }));
const { id: testerId } = await must(api('POST', '/api/testers', { hederaAccountId: tester.id, evmAddress: tester.evm })); // registering twice returns the same id
await approveToken(tester.client, token, tester.id, dep.escrowContractId, 500_000);
await exec(tester.client, dep.escrowContractId, 'stakeBond', new ContractFunctionParameters().addUint256(500_000));
const A = await fundCampaign(dev, 10_000_000);
console.log(`dev ${dev.id} tester ${tester.id} campaign A chain #${A.chainCampaignId}`);

const server = await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const page = await browser.newPage(); const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(e.message));
await page.goto(APP); await page.addScriptTag({ content: rrwebSrc });
await page.evaluate(() => { window.__ev = []; rrweb.record({ emit: (e) => window.__ev.push(e) }); });
for (const sel of ['#add', '#add-holo', '#add']) { await page.click(sel); await page.waitForTimeout(250); }
await page.fill('#coupon', 'WELCOME5'); await page.waitForTimeout(300); await page.click('#checkout'); await page.waitForTimeout(500);
const rec = { events: await page.evaluate(() => window.__ev), consoleErrors };
await page.close();

// ---------------------------------------------------------------- F1 model down
let before = await remaining(A.chainCampaignId);
const f1 = await report(A.id, testerId, rec);
await runFor(browser, f1.reportId, 'llm');
let r = await row(f1.reportId);
await sleep(4000);
check('F1 model down: INCONCLUSIVE, developer not charged', r.verdict === 'INCONCLUSIVE' && (await remaining(A.chainCampaignId)) === before, r.reason);

// ---------------------------------------------------------------- F2 fee fails
const w0 = await tokenBalance(tester.id, dep.usdcTokenId);
const f2 = await report(A.id, testerId, rec);
await runFor(browser, f2.reportId, 'fee');
r = await row(f2.reportId);
check('F2 fee fails: verdict kept, on HCS, money error flagged', r.verdict === 'REPRODUCED' && r.hcs_seq > 0 && /report fee/.test(r.money_error ?? ''), r.money_error);

// ---------------------------------------------------------------- F3 payout fails (new campaign so the bug isn't a duplicate)
const B = await fundCampaign(dev, 1_000_000); // 1 USDC: also used for F4/F5
const C = await fundCampaign(dev, 1_000_000);
const f3 = await report(C.id, testerId, rec);
await runFor(browser, f3.reportId, 'payout');
r = await row(f3.reportId);
await sleep(5000);
const w1 = await tokenBalance(tester.id, dep.usdcTokenId);
check('F3 payout fails: REPRODUCED on HCS, unpaid, money error flagged', r.verdict === 'REPRODUCED' && !r.payout_tx && r.hcs_seq > 0 && /payout/.test(r.money_error ?? ''), r.money_error);

// ---------------------------------------------------------------- F4 low budget, F5 used up
const f4 = await report(B.id, testerId, rec);
const f5 = await report(B.id, testerId, rec); // queued while there is still budget
await runFor(browser, f4.reportId, null);
r = await row(f4.reportId);
await sleep(6000);
const leftB = await remaining(B.chainCampaignId);
check('F4 low budget: payout capped to what the escrow holds', r.verdict === 'REPRODUCED' && !!r.payout_tx && /budget low/.test(r.reason) && leftB < 50_000, `${r.reason} | left ${leftB / 1e6}`);
await sleep(6000);
await runFor(browser, f5.reportId, null);
r = await row(f5.reportId);
check('F5 budget used up: queued report skipped, no fee', r.verdict === 'INCONCLUSIVE' && /No fee charged/.test(r.reason) && (await remaining(B.chainCampaignId)) === leftB, r.reason);
const refused = await report(B.id, testerId, rec);
check('F5 budget used up: new sessions refused', refused.refused === 410, refused.refused);

await sleep(5000);
const wEnd = await tokenBalance(tester.id, dep.usdcTokenId);
check('tester was paid exactly for F2 (3) and F4 (capped), not for F3', wEnd - w0 > 3_000_000 && wEnd - w0 < 4_000_000 && w1 - w0 === 3_000_000, `+${(wEnd - w0) / 1e6} USDC`);
await browser.close(); server.close();
console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
