// Live check of the hosted demo shop with the tester package, against the real API and the real agent:
// start a session for a pre-bonded tester (handoff pass, as qa-init's tester page does), redeem it on the shop,
// reproduce the planted checkout bug, report it, end the session, and wait for the agent's verdict. Run where data/demo-campaign-testnet.json lives (testnet play money only).
//
//   SHOP_URL=https://try.example.com API_URL=https://testnet-api.example.com TESTER=1 node scripts/live.mjs
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../../apps/agent/package.json', import.meta.url))('playwright');
const SHOP = (process.env.SHOP_URL || '').replace(/\/$/, '');
const API = (process.env.API_URL || '').replace(/\/$/, '');
if (!SHOP || !API) throw new Error('set SHOP_URL and API_URL');
const rec = JSON.parse(await readFile(new URL('../../../data/demo-campaign-testnet.json', import.meta.url), 'utf8'));
const tester = rec.testers[Number(process.env.TESTER || 1) - 1];
const step = (name, detail = '') => console.log(`✔ ${name}`, detail);

// The bot check refuses headless Chrome (that is its job). HEADED=1 opens a normal window; on a server without a
// screen run it under a virtual one: `xvfb-run -a env HEADED=1 ... node scripts/live.mjs`.
const browser = await chromium.launch(process.env.HEADED ? { headless: false, args: ['--disable-blink-features=AutomationControlled'] } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors = []; page.on('pageerror', (e) => pageErrors.push(e.message));
const apiCalls = []; page.on('response', (r) => { if (r.url().startsWith(API)) apiCalls.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`); });

try {
  // Sessions start on qa-init's own site. This script does what that page does, without the web app: start the
  // session with handoff (the token Cloudflare's always-pass test key hands out), then open the shop's tester page
  // with the one-time pass in the fragment; the package redeems it.
  const res = await fetch(`${API}/api/tester-sessions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ campaignId: rec.campaign.id, testerId: tester.testerId, testerKey: tester.testerKey, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', handoff: true }),
  });
  const started = await res.json().catch(() => ({}));
  apiCalls.push(`POST /api/tester-sessions ${res.status} (script, handoff)`);
  if (res.status !== 201 || !started.pass) throw new Error(`session start refused: ${res.status} ${started.error ?? ''}`);
  if (started.appUrl && new URL(started.appUrl).host !== new URL(SHOP).host) console.log(`  note: the campaign's appUrl is ${started.appUrl}, not ${SHOP}: the redeem will be refused (origin)`);
  step('session started with a handoff pass', started.sessionId);
  await page.goto(`${SHOP}/tester#qa-pass=${encodeURIComponent(started.pass)}`);
  await page.getByRole('region', { name: 'qa-init tester session' }).waitFor({ timeout: 30000 });
  if (page.url().includes('qa-pass')) throw new Error('the pass is still in the address bar');
  step('pass redeemed and the recording pill is showing', page.url());

  await page.fill('#coupon', 'WELCOME5');
  for (let i = 0; i < 3; i++) await page.click('#add');
  await page.click('#checkout');
  await page.waitForTimeout(7000); // one events batch
  step('reproduced the checkout bug in the shop');

  await page.getByRole('button', { name: 'Report bug' }).click();
  await page.fill('#qa-r-title', 'Checkout breaks with a coupon and 3 items');
  await page.fill('#qa-r-expected', 'A total and an order confirmation');
  await page.fill('#qa-r-actual', 'No total shows and the button does nothing');
  await page.getByRole('button', { name: 'Send to the agent' }).click();
  await page.getByRole('heading', { name: 'Report sent' }).waitFor({ timeout: 30000 });
  step('report sent');
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'End session' }).click();
  await page.getByRole('button', { name: 'End session' }).click();
  await page.getByRole('status').filter({ hasText: 'Session ended' }).waitFor({ timeout: 30000 });
  step('session ended');
} catch (e) {
  console.log(`✘ stopped: ${e.message.split('\n')[0]}`);
  console.log('  visible alerts:', JSON.stringify(await page.getByRole('alert').allTextContents().catch(() => [])));
} finally {
  console.log('API calls from the page:', apiCalls.join(' | ') || 'none');
  console.log('page errors:', pageErrors.length, pageErrors.slice(0, 3).join(' | '));
  await browser.close();
}

// The agent's verdict on the newest report of this campaign.
for (let i = 0; i < 40; i++) {
  const reports = await (await fetch(`${API}/api/campaigns/${rec.campaign.id}/reports`)).json();
  const r = reports[0];
  if (r && r.verdict !== 'PENDING') { console.log(`agent verdict: ${r.verdict}${r.severity ? ` (${r.severity})` : ''}: ${r.reason}`); console.log(`payout tx: ${r.payoutTx ?? 'none'} | verdict topic #${r.hcsSeq ?? '-'}`); process.exit(0); }
  if (!r && i > 3) { console.log('no report reached the API'); process.exit(1); }
  await new Promise((s) => setTimeout(s, 5000));
}
console.log('no verdict within 200 s');
process.exit(1);
