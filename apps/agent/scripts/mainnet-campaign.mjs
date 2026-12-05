// First real campaign on MAINNET (Phase 2 exit check). Spends real HBAR/USDC from the agent's operator account:
// demo developer funds a small campaign, demo tester bonds and reports one real bug + one fake report on the demo shop,
// the mainnet agent verifies, pays / slashes, and logs verdicts to HCS.
// Demo account keys are saved to data/mainnet-demo-accounts.json (0600, gitignored) so their funds can be swept back later.
// Usage: E2E_ALLOW_MAINNET=1 HEDERA_NETWORK=mainnet node scripts/mainnet-campaign.mjs   (mainnet API + agent must be running)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@qa-init/hedera';
import { NETWORK, OPERATOR_ID, HASHSCAN, makeClient, exec, approveToken, tokenBalance, mirror, sleep, ContractFunctionParameters, Hbar } from '@qa-init/hedera';
import { serve } from '../../../examples/demo-shop/server.mjs';
import { dep, campaignCount, bondOf } from '../src/chain.mjs';

if (NETWORK !== 'mainnet' || process.env.E2E_ALLOW_MAINNET !== '1') throw new Error('mainnet only, and set E2E_ALLOW_MAINNET=1');
const API = process.env.API_URL || 'http://127.0.0.1:18791';
const APP = 'http://127.0.0.1:4173';
const BUDGET = 3_000_000; // 3 USDC
const BOND = 500_000;
const payouts = { session: 0, bug: { low: 0.5, medium: 1, high: 1.5 } };
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const operator = makeClient();
const token = TokenId.fromString(dep.usdcTokenId);
const keysFile = fileURLToPath(new URL('../../../data/mainnet-demo-accounts.json', import.meta.url));
const checks = []; const record = { startedAt: new Date().toISOString(), txs: {} };
const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
async function api(method, p, body, token) {
  const res = await fetch(API + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); if (!res.ok) throw new Error(`${method} ${p} ${res.status}: ${t}`); return t ? JSON.parse(t) : null;
}

const saved = [];
async function newAccount(label, hbar, usdc) {
  const key = PrivateKey.generateECDSA();
  const id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(hbar))
    .setMaxAutomaticTokenAssociations(-1).execute(operator)).getReceipt(operator)).accountId.toString();
  saved.push({ label, id, evm: '0x' + key.publicKey.toEvmAddress(), key: key.toStringDer() });
  await writeFile(keysFile, JSON.stringify(saved, null, 2), { mode: 0o600 }); // save before funding, so nothing can be stranded
  await (await new TransferTransaction().addTokenTransfer(token, AccountId.fromString(OPERATOR_ID), -usdc).addTokenTransfer(token, id, usdc).execute(operator)).getReceipt(operator);
  return { id, key, evm: '0x' + key.publicKey.toEvmAddress(), client: makeClient(id, key) };
}

async function testerSession(browser, campaignId, testerId, actions, report) {
  const s = await api('POST', '/api/tester-sessions', { campaignId, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } });
  const page = await browser.newPage(); const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e.message)));
  await page.goto(APP + '/'); await page.addScriptTag({ content: rrwebSrc });
  await page.evaluate(() => { window.__ev = []; rrweb.record({ emit: (e) => window.__ev.push(e) }); });
  await actions(page);
  const events = await page.evaluate(() => window.__ev); await page.close();
  await api('POST', `/api/tester-sessions/${s.sessionId}/events`, { seq: 0, events, consoleErrors, failedRequests: [] }, s.token);
  const r = await api('POST', '/api/reports', { sessionId: s.sessionId, ...report, atTimestamp: Date.now() }, s.token);
  await api('POST', `/api/tester-sessions/${s.sessionId}/end`, {}, s.token);
  return r.reportId;
}

// ---------------------------------------------------------------- 1. demo developer + tester, real campaign on mainnet
const dev = await newAccount('demo-developer', 8, BUDGET);
const tester = await newAccount('demo-tester', 3, BOND);
console.log(`mainnet: developer ${dev.id}, tester ${tester.id} (keys in ${keysFile})`);
await sleep(5000);
await approveToken(dev.client, token, dev.id, dep.escrowContractId, BUDGET);
const created = await exec(dev.client, dep.escrowContractId, 'createCampaign', new ContractFunctionParameters().addUint256(BUDGET).addUint64(1800), 1_700_000);
record.txs.createCampaign = created.txId;
check('developer funds a 3 USDC campaign on mainnet (30 min, auto-refund scheduled)', created.status === 'SUCCESS', `${HASHSCAN}/transaction/${created.txId}`);
await sleep(5000);
const chainCampaignId = await campaignCount();
await approveToken(tester.client, token, tester.id, dep.escrowContractId, BOND);
const bonded = await exec(tester.client, dep.escrowContractId, 'stakeBond', new ContractFunctionParameters().addUint256(BOND), 300_000);
record.txs.stakeBond = bonded.txId;
check('tester stakes the 0.50 USDC bond', bonded.status === 'SUCCESS', `${HASHSCAN}/transaction/${bonded.txId}`);
await sleep(5000);

const campaign = await api('POST', '/api/campaigns', { appUrl: APP + '/', developerAccountId: dev.id, chainCampaignId, payouts });
const { id: testerId, testerKey } = await api('POST', '/api/testers', { hederaAccountId: tester.id, evmAddress: tester.evm, github: 'qa-init-demo' });
check('campaign registered (budget read from chain)', campaign.budgetUsdc === BUDGET / 1e6, `${campaign.id} chain #${chainCampaignId}`);
record.campaign = { id: campaign.id, chainCampaignId };

// ---------------------------------------------------------------- 2. tester sessions
const server = await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const w = (p, ms = 300) => p.waitForTimeout(ms);
const realId = await testerSession(browser, campaign.id, testerId, async (p) => {
  await p.click('#add'); await w(p); await p.click('#add-holo'); await w(p); await p.click('#add'); await w(p);
  await p.fill('#coupon', 'WELCOME5'); await w(p, 400); await p.click('#checkout'); await w(p, 500);
}, { title: 'Checkout breaks with a coupon and 3 items', expected: 'Total is shown with the discount applied', actual: 'Clicking Checkout shows no total and the page throws an error' });
const fakeId = await testerSession(browser, campaign.id, testerId, async (p) => {
  await p.click('#add'); await w(p); await p.click('#add-skin'); await w(p); await p.click('#checkout'); await w(p, 500);
}, { title: 'Add to cart does nothing', expected: 'Item count goes up', actual: 'Clicking Add to cart leaves Items at 0 and the total is $0' });
await browser.close();

// ---------------------------------------------------------------- 3. wait for the mainnet agent
let reports = [];
for (let i = 0; i < 60; i++) {
  reports = await api('GET', `/api/campaigns/${campaign.id}/reports`);
  if (reports.length === 2 && reports.every((r) => r.verdict !== 'PENDING')) break;
  await sleep(5000);
}
server.close();
const real = reports.find((r) => r.id === realId); const fake = reports.find((r) => r.id === fakeId);
record.reports = reports.map((r) => ({ id: r.id, verdict: r.verdict, severity: r.severity, payoutTx: r.payoutTx, hcsSeq: r.hcsSeq, reason: r.reason }));
check('real bug REPRODUCED and the tester paid on mainnet', real?.verdict === 'REPRODUCED' && !!real.payoutTx, `${real?.severity}: ${real?.reason} | ${HASHSCAN}/transaction/${real?.payoutTx}`);
check('fake report NOT_REPRODUCED and bond slashed', fake?.verdict === 'NOT_REPRODUCED', fake?.reason);

await sleep(7000);
const wallet = await tokenBalance(tester.id, dep.usdcTokenId);
check('tester wallet holds the payout', wallet === Math.round(payouts.bug[real?.severity] * 1e6), `${wallet / 1e6} USDC`);
check('bond slashed once', (await bondOf(tester.evm)) === BOND - 100_000);
for (const r of [real, fake]) {
  const m = await mirror(`/topics/${dep.verdictsTopicId}/messages/${r?.hcsSeq}`).catch(() => null);
  const msg = m ? JSON.parse(Buffer.from(m.message, 'base64').toString()) : null;
  check(`verdict ${r?.verdict} on HCS`, msg?.reportId === r?.id, `${HASHSCAN}/topic/${dep.verdictsTopicId} #${r?.hcsSeq}`);
}
const pnl = await api('GET', '/api/agent/pnl');
record.pnl = pnl; record.finishedAt = new Date().toISOString();
console.log(`agent P&L: revenue $${pnl.revenueUsd}, costs $${pnl.costsUsd}, profit $${pnl.profitUsd}`);
await writeFile(new URL(`../../../data/mainnet-campaign-${Date.now()}.json`, import.meta.url), JSON.stringify(record, null, 2));
console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);
