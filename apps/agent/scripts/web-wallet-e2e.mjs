// Web app wallet flows on TESTNET, driven in a real browser with an injected EIP-1193 wallet:
//   A. /campaigns/new: install check, connect, allow, fund the escrow, register -> a campaign exists
//   B. /test: register as a tester, connect, allow, stake the bond -> the bond is in the escrow
//   C. the campaign page: developer key, Pay on a report that needs a decision -> the tester is paid
// The wallet is a fresh throwaway testnet account created here; its key never leaves this process.
// Run next to a deployed stack: WEB_URL (the web app), API_URL (testnet API), APP_URL (an app with the tester package).
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { JsonRpcProvider, Wallet } from 'ethers';
import { AccountCreateTransaction, PrivateKey, TransferTransaction, AccountId, TokenId } from '@qa-init/hedera';
import { NETWORK, OPERATOR_ID, makeClient, tokenBalance, sleep, Hbar } from '@qa-init/hedera';
import { q } from '@qa-init/db';
import { dep, bondOf } from '../src/chain.mjs';

if (NETWORK !== 'testnet') throw new Error('web-wallet-e2e runs on testnet only');
const WEB = (process.env.WEB_URL || 'http://127.0.0.1:18800').replace(/\/$/, '');
const API = (process.env.API_URL || 'http://127.0.0.1:18790').replace(/\/$/, '');
const APP = (process.env.APP_URL || 'https://try.35-154-253-246.sslip.io').replace(/\/$/, '');
const RPC = process.env.HEDERA_JSON_RPC_TESTNET || 'https://testnet.hashio.io/api';
const CHAIN_ID = '0x128';
const BUDGET = 5; // the form wants at least one high bug with fees (3.35 USDC)
const rrwebSrc = await readFile(new URL('../node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');

const checks = [];
const check = (name, ok, detail) => { checks.push(ok); console.log(`${ok ? '✔' : '✘'} ${name}`, detail ?? ''); };
async function api(method, path, body, headers = {}) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const must = async (p) => { const r = await p; if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const until = async (pred, label, tries = 60, ms = 5000) => {
  for (let i = 0; i < tries; i++) { const v = await pred(); if (v) return v; await sleep(ms); }
  throw new Error(`timed out waiting for ${label}`);
};

// ---------------------------------------------------------------- a throwaway account that plays developer and tester
const operator = makeClient();
const token = TokenId.fromString(dep.usdcTokenId);
// The account is kept in data/ (ignored, owner-only) so a rerun reuses it instead of spending HBAR on a new one.
const provider = new JsonRpcProvider(RPC);
async function throwaway(file, hbar, usdcMicro) {
  const keyFile = new URL(`../../../data/${file}`, import.meta.url);
  const saved = await readFile(keyFile, 'utf8').then(JSON.parse).catch(() => null);
  const key = saved ? PrivateKey.fromStringECDSA(saved.key) : PrivateKey.generateECDSA();
  let id = saved?.accountId;
  if (!id) {
    id = (await (await new AccountCreateTransaction().setECDSAKeyWithAlias(key).setInitialBalance(new Hbar(hbar))
      .setMaxAutomaticTokenAssociations(-1).execute(operator)).getReceipt(operator)).accountId.toString();
    await writeFile(keyFile, JSON.stringify({ accountId: id, key: key.toStringRaw() }), { mode: 0o600 });
  }
  if (await tokenBalance(id, dep.usdcTokenId).catch(() => 0) < usdcMicro) {
    await (await new TransferTransaction().addTokenTransfer(token, AccountId.fromString(OPERATOR_ID), -usdcMicro).addTokenTransfer(token, id, usdcMicro)
      .execute(operator)).getReceipt(operator);
  }
  return { accountId: id, wallet: new Wallet('0x' + key.toStringRaw(), provider) };
}
// The escrow refuses to pay a campaign's own developer, so the tester is a second account.
const developer = await throwaway('web-wallet-e2e-account.json', Number(process.env.E2E_HBAR || 12), (BUDGET + 1) * 1e6);
const testerAcct = await throwaway('web-wallet-e2e-tester.json', Number(process.env.E2E_TESTER_HBAR || 10), 1e6);
let { accountId, wallet } = developer; // the injected wallet signs as whoever `wallet` is
console.log(`testnet developer ${developer.accountId} (${developer.wallet.address}), tester ${testerAcct.accountId} (${testerAcct.wallet.address})`);
await sleep(6000);

// ---------------------------------------------------------------- the injected wallet
const sent = [];
async function walletRequest(method, params) {
  try {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { value: [wallet.address.toLowerCase()] };
    if (method === 'eth_chainId') return { value: CHAIN_ID };
    if (method === 'wallet_switchEthereumChain' || method === 'wallet_addEthereumChain') {
      const asked = params?.[0]?.chainId;
      if (asked !== CHAIN_ID) return { error: { code: 4902, message: `test wallet only knows ${CHAIN_ID}, asked for ${asked}` } };
      return { value: null };
    }
    if (method === 'eth_sendTransaction') {
      const t = params[0];
      if (t.from && t.from.toLowerCase() !== wallet.address.toLowerCase()) return { error: { code: 4100, message: 'wrong from address' } };
      // A legacy transaction at the network's gas price: ethers' default doubles the price for EIP-1559, which
      // makes Hedera's relay ask for twice the HBAR up front.
      const gasPrice = BigInt(await provider.send('eth_gasPrice', []));
      const tx = await wallet.sendTransaction({ to: t.to, data: t.data, value: t.value ?? 0, gasLimit: t.gas ? BigInt(t.gas) : undefined, gasPrice, type: 0 });
      sent.push({ to: t.to, selector: (t.data || '').slice(0, 10), hash: tx.hash });
      console.log(`   wallet signed ${(t.data || '').slice(0, 10)} to ${t.to} -> ${tx.hash}`);
      return { value: tx.hash };
    }
    return { value: await provider.send(method, params ?? []) };
  } catch (e) {
    return { error: { code: e.code === 'ACTION_REJECTED' ? 4001 : -32000, message: String(e.shortMessage || e.message).slice(0, 300) } };
  }
}

const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
await context.exposeFunction('__qaWallet', walletRequest);
await context.addInitScript(() => {
  window.ethereum = {
    isMetaMask: true,
    request: async ({ method, params }) => {
      const r = await window.__qaWallet(method, params ?? []);
      if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
      return r.value;
    },
    on() {}, removeListener() {},
  };
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

/** The button of the numbered step whose title matches, inside `scope`. */
const stepButton = (scope, title) => scope.locator('div', { has: page.getByText(title) }).last().getByRole('button').first();
async function runStep(scope, title, doneLabel, timeoutMs = 120_000) {
  const btn = stepButton(scope, title);
  await btn.waitFor({ timeout: 30_000 });
  await until(async () => (await btn.isEnabled()) || doneLabel.test(await btn.innerText()), `step "${title}" to be ready`, 30, 1000);
  if (!doneLabel.test(await btn.innerText())) await btn.click();
  const row = page.locator('div', { has: page.getByText(title) }).last();
  const t0 = Date.now();
  for (;;) {
    const label = await btn.innerText().catch(() => '');
    if (doneLabel.test(label)) return true;
    // The form replaces its step rows with a success view once the last step is through.
    if (await page.getByRole('button', { name: 'Open your campaign' }).isVisible().catch(() => false)) return true;
    // Same for the bond steps: the page drops them once the stake is in. The caller checks the chain next.
    if (!(await row.count())) return true;
    const alert = await row.getByRole('alert').first().innerText().catch(() => '');
    if (alert) { console.log(`   step "${title}" failed: ${alert.slice(0, 300)}`); return false; }
    if (Date.now() - t0 > timeoutMs) { console.log(`   step "${title}" timed out; button says "${label}"; row: ${(await row.innerText()).replace(/\s+/g, ' ').slice(0, 300)}`); return false; }
    await sleep(1500);
  }
}

let campaignId = null; let devKey = null; let testerId = null; let testerKey = null;
try {
  // -------------------------------------------------------------- A. fund a campaign from the form
  await page.goto(`${WEB}/campaigns/new?net=testnet`, { waitUntil: 'networkidle' });
  await page.fill('input[name=appUrl]', APP);
  await page.locator('input[name=appUrl]').locator('xpath=following-sibling::button').click();
  await page.getByText(/Found the qa-init tester page/).waitFor({ timeout: 30_000 });
  check('A install check finds the tester page', true, APP);
  await page.getByLabel('Budget').fill(String(BUDGET));
  const before = await tokenBalance(accountId, dep.usdcTokenId);
  check('A connect wallet', await runStep(page, 'Connect your wallet', /connected/i));
  check('A allow the escrow (ERC-20 approve on the HTS token)', await runStep(page, /Allow the escrow to/, /allowed/i));
  check('A create the campaign in the escrow', await runStep(page, /Create the campaign in/, /funded|created|done/i, 180_000));
  const open = page.getByRole('button', { name: 'Open your campaign' });
  await open.waitFor({ timeout: 90_000 });
  devKey = await page.evaluate(() => { for (let i = 0; i < sessionStorage.length; i++) { const v = sessionStorage.getItem(sessionStorage.key(i)); if (v && /^[A-Za-z0-9_-]{16,}$/.test(v)) return v; } return null; });
  await open.click();
  await page.waitForURL(/\/campaigns\/c_[0-9a-f]+/, { timeout: 30_000 });
  campaignId = new URL(page.url()).pathname.split('/').pop();
  const c = await must(api('GET', `/api/campaigns/${campaignId}`));
  await sleep(5000);
  const after = await tokenBalance(accountId, dep.usdcTokenId);
  check('A campaign registered with the chain budget', c.budgetUsdc === BUDGET, `${campaignId}, chain #${c.chainCampaignId}, ${c.budgetUsdc} USDC`);
  check('A wallet paid the budget', before - after === BUDGET * 1e6, `${(before - after) / 1e6} USDC left the wallet`);

  // -------------------------------------------------------------- B. register as a tester and stake the bond
  ({ accountId, wallet } = testerAcct);
  await page.goto(`${WEB}/test?net=testnet`, { waitUntil: 'networkidle' });
  await page.fill('input[name=hederaAccountId]', accountId);
  await page.getByRole('button', { name: 'Register as a tester' }).click();
  await page.getByText(/Stake the .* bond from your wallet/).waitFor({ timeout: 60_000 });
  const stored = await page.evaluate(() => { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('qa-init.tester')) out.push(localStorage.getItem(k)); } return out; });
  const rec = stored.map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean)
    .flatMap((o) => (o.testers ? Object.values(o.testers) : o.testerId ? [o] : Object.values(o))).find((o) => o && (o.testerId || o.id));
  testerId = rec?.testerId ?? rec?.id; testerKey = rec?.testerKey ?? rec?.key;
  check('B registered from the page', !!testerId && !!testerKey, testerId);
  check('B connect wallet', await runStep(page, 'Connect your wallet', /connected/i));
  check('B allow the bond', await runStep(page, /Allow the escrow to take/, /allowed/i));
  check('B stake the bond', await runStep(page, 'Stake the bond in the escrow', /staked/i, 180_000));
  await sleep(5000);
  // The mirror node can run minutes behind; a late read must not stop the run before the review flow.
  let bond = null;
  for (let i = 0; i < 12 && bond !== 500_000; i++) { bond = await bondOf(wallet.address).catch(() => null); if (bond !== 500_000) await sleep(5000); }
  check('B bond is in the escrow', bond === 500_000, bond === null ? 'mirror node did not answer' : `${bond / 1e6} USDC`);

  // -------------------------------------------------------------- C. a report that needs a decision, paid from the page
  const file = async (title, actual) => {
    const s = await must(api('POST', '/api/tester-sessions', { campaignId, testerId, testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', botd: { bot: false } }));
    const auth = { authorization: `Bearer ${s.token}` };
    const p = await browser.newPage();
    const consoleErrors = []; p.on('pageerror', (e) => consoleErrors.push(String(e.message)));
    await p.goto(APP + '/');
    await p.addScriptTag({ content: rrwebSrc });
    await p.evaluate(() => { window.__ev = []; rrweb.record({ emit: (e) => window.__ev.push(e) }); });
    for (const sel of ['#add', '#add-holo', '#add']) { await p.click(sel); await p.waitForTimeout(250); }
    await p.fill('#coupon', 'WELCOME5'); await p.waitForTimeout(400); await p.click('#checkout'); await p.waitForTimeout(500);
    const events = await p.evaluate(() => window.__ev); await p.close();
    for (let i = 0, seq = 0; i < events.length; i += 200, seq++) await must(api('POST', `/api/tester-sessions/${s.sessionId}/events`, { seq, events: events.slice(i, i + 200), consoleErrors: seq === 0 ? consoleErrors : [], failedRequests: [] }, auth));
    const r = await must(api('POST', '/api/reports', { sessionId: s.sessionId, title, expected: 'Total is shown with the discount applied', actual, atTimestamp: Date.now() }, auth));
    await must(api('POST', `/api/tester-sessions/${s.sessionId}/end`, {}, auth));
    return r.reportId;
  };
  const report = async (id) => (await must(api('GET', `/api/campaigns/${campaignId}/reports`))).find((r) => r.id === id);
  const first = await file('Checkout breaks with a coupon and 3 items', 'Clicking Checkout shows no total and the page throws an error');
  const rFirst = await until(async () => { const r = await report(first); return r?.verdict !== 'PENDING' && r; }, 'first verdict');
  check('C agent verified a real bug on the new campaign', rFirst.verdict === 'REPRODUCED', `${rFirst.verdict} ${rFirst.severity ?? ''}`);
  const second = await file('Discount code crashes checkout', 'With code WELCOME5 and three stickers in the cart, pressing Checkout gives a blank total and a TypeError');
  const rSecond = await until(async () => { const r = await report(second); return r?.verdict !== 'PENDING' && r; }, 'second verdict');
  // Same trick as the phase 2 suite: turn the checked duplicate into one that needs the developer's decision.
  await q("UPDATE reports SET verdict='INCONCLUSIVE', reviewed_by=NULL, duplicate_of=NULL WHERE id=$1", [second]);
  const walletBefore = await tokenBalance(accountId, dep.usdcTokenId);
  await page.goto(`${WEB}/campaigns/${campaignId}?net=testnet`, { waitUntil: 'networkidle' });
  const keyBox = page.getByPlaceholder('Developer key');
  if (await keyBox.count()) { await keyBox.first().fill(devKey ?? ''); await keyBox.first().press('Enter').catch(() => {}); const save = page.getByRole('button', { name: /save|use|unlock/i }); if (await save.count()) await save.first().click(); }
  const pay = page.getByRole('button', { name: /^Pay/ }).first();
  await pay.waitFor({ timeout: 30_000 });
  const sev = page.getByRole('radio', { name: /low/i }).or(page.getByRole('button', { name: /^low/i })).first();
  if (await sev.count()) await sev.click().catch(() => {});
  const select = page.locator('select').first();
  if (await select.count()) await select.selectOption({ label: /low/i }).catch(() => select.selectOption('low').catch(() => {}));
  await until(async () => pay.isEnabled(), 'Pay button to be enabled', 20, 1000);
  await pay.click();
  const confirm = page.getByRole('button', { name: /confirm|yes, pay/i });
  if (await confirm.count()) await confirm.first().click();
  const rPaid = await until(async () => { const r = await report(second); return r?.verdict === 'REPRODUCED' && r; }, 'developer decision to be applied', 40);
  check('C Pay from the page settled the report', !!rPaid.payoutTx, `${rPaid.verdict} ${rPaid.severity}, was ${rSecond.verdict}, paid ${rPaid.paidUsdc}`);
  await sleep(5000);
  const walletAfter = await tokenBalance(accountId, dep.usdcTokenId);
  check('C the tester wallet received the payout', walletAfter > walletBefore, `+${(walletAfter - walletBefore) / 1e6} USDC`);

  // A third report, again turned into one that needs a decision, rejected from the page.
  const third = await file('Coupon makes checkout fail', 'Three stickers plus WELCOME5: Checkout leaves the total empty and logs a TypeError');
  await until(async () => { const r = await report(third); return r?.verdict !== 'PENDING' && r; }, 'third verdict');
  await q("UPDATE reports SET verdict='INCONCLUSIVE', reviewed_by=NULL, duplicate_of=NULL WHERE id=$1", [third]);
  await page.goto(`${WEB}/campaigns/${campaignId}?net=testnet`, { waitUntil: 'networkidle' });
  const keyBox2 = page.getByPlaceholder('Developer key');
  if (await keyBox2.count()) { await keyBox2.first().fill(devKey ?? ''); await keyBox2.first().press('Enter').catch(() => {}); }
  const reject = page.getByRole('button', { name: 'Reject the report' }).first();
  await reject.waitFor({ timeout: 30_000 });
  await until(async () => reject.isEnabled(), 'Reject button to be enabled', 20, 1000);
  await reject.click();
  const rRejected = await until(async () => { const r = await report(third); return r?.verdict === 'NOT_REPRODUCED' && r; }, 'rejection to be applied', 40);
  check('C Reject from the page closed the report unpaid', !Number(rRejected.paidUsdc), `${rRejected.verdict}, paid ${rRejected.paidUsdc}`);

  // -------------------------------------------------------------- D. the Tachi rail's two screens (optional)
  if (process.env.TACHI_CAMPAIGN_ID && process.env.TACHI_DEVELOPER) {
    await page.goto(`${WEB}/campaigns/new?net=testnet`, { waitUntil: 'networkidle' });
    await page.fill('input[name=appUrl]', APP);
    await page.locator('input[name=appUrl]').locator('xpath=following-sibling::button').click();
    await page.getByText(/Found the qa-init tester page/).waitFor({ timeout: 30_000 });
    await page.getByLabel('Budget').fill(String(process.env.TACHI_BUDGET || 5));
    await page.locator('input[name=rail][value=tachi]').check();
    await page.fill('input[name=tachiAddress]', process.env.TACHI_DEVELOPER);
    await page.fill('input[name=chainCampaignId]', String(process.env.TACHI_CAMPAIGN_ID));
    await page.getByRole('button', { name: 'Register with qa-init' }).click();
    await page.getByRole('button', { name: 'Open your campaign' }).waitFor({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Open your campaign' }).click();
    await page.waitForURL(/\/campaigns\/c_[0-9a-f]+/, { timeout: 30_000 });
    const tachiCampaign = await must(api('GET', `/api/campaigns/${new URL(page.url()).pathname.split('/').pop()}`));
    check('D Tachi campaign registered from the form', tachiCampaign.rail === 'tachi' && tachiCampaign.chainCampaignId === Number(process.env.TACHI_CAMPAIGN_ID),
      `${tachiCampaign.id}, Tachi #${tachiCampaign.chainCampaignId}, budget ${tachiCampaign.budgetUsdc}`);
    check('D its page shows the rail', await page.getByText(/Paid on Bitcoin/i).first().waitFor({ timeout: 20_000 }).then(() => true, () => false));
    if (process.env.TACHI_TESTER_ADDRESS) {
      await page.goto(`${WEB}/test?net=testnet`, { waitUntil: 'networkidle' });
      await page.fill('input[name=tachiAddress]', process.env.TACHI_TESTER_ADDRESS);
      await page.getByRole('button', { name: 'Save address' }).click();
      const savedT = await until(async () => { const t = await must(api('GET', `/api/testers/${testerId}`)); return t.tachiAddress && t; }, 'Tachi address to be saved', 12, 2500);
      check('D tester saved a Tachi address from the page', savedT.tachiAddress === process.env.TACHI_TESTER_ADDRESS.toLowerCase(), `${savedT.tachiAddress}, bonded ${savedT.tachiBonded}`);
    }
  }
} catch (e) {
  check(`stopped: ${e.message.slice(0, 300)}`, false);
  await page.screenshot({ path: new URL('../../../data/web-wallet-e2e-fail.png', import.meta.url).pathname, fullPage: true }).catch(() => {});
  console.log('   page text near the failure:', (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 900));
}
console.log(`page errors: ${pageErrors.length}${pageErrors.length ? ' ' + pageErrors.slice(0, 3).join(' | ') : ''}`);
console.log(`wallet transactions: ${sent.map((s) => `${s.selector} ${s.hash}`).join(', ')}`);
console.log(`campaign ${campaignId ?? '-'} | account ${accountId}`);
console.log(`${checks.filter(Boolean).length}/${checks.length} checks passed`);
await browser.close();
process.exit(checks.every(Boolean) ? 0 : 1);
