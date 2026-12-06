// Headless end-to-end check of the qa-init tester package on the demo shop, against a local mock API.
// Never touches the live API, real testers, campaigns, reports or wallets.
//   corepack pnpm --filter qa-init build && node examples/demo-shop-tester/scripts/e2e.mjs
// Screenshots go to examples/demo-shop-tester/e2e-out/ (git-ignored).
import http from 'node:http';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const repo = new URL('../../../', import.meta.url);
const out = new URL('../e2e-out/', import.meta.url);
const { chromium } = createRequire(new URL('apps/agent/package.json', repo))('playwright');

// ------------------------------------------------------------------ mock qa-init API
const calls = [];
const SESSION = { sessionId: 's_mock1', token: 'tok_mock_secret' };
const GOOD_PASS = 'pass_mock_good';
let passUsed = false;
const api = http.createServer(async (req, res) => {
  const cors = { 'access-control-allow-origin': req.headers.origin || '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, GET, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  calls.push({ at: Date.now(), method: req.method, path: req.url, auth: req.headers.authorization || null, body });
  const reply = (status, data) => { res.writeHead(status, { ...cors, ...(data ? { 'content-type': 'application/json' } : {}) }); res.end(data ? JSON.stringify(data) : undefined); };
  const authed = req.headers.authorization === `Bearer ${SESSION.token}`;
  if (req.url === '/api/tester-sessions/redeem') {
    // One good pass, usable once, like the real API; anything else is a wrong or used pass.
    if (body.pass !== GOOD_PASS || passUsed || body.campaignId !== 'c_mock1') {
      return reply(410, { error: 'this sign-in pass is wrong, expired or already used: start the session again on qa-init', code: 'PASS_INVALID' });
    }
    passUsed = true;
    await new Promise((r) => setTimeout(r, 300)); // long enough to look at the address bar mid-redeem
    return reply(201, { ...SESSION, expiresAt: new Date(Date.now() + 2 * 3600e3).toISOString() });
  }
  if (req.url === '/api/tester-sessions') {
    if (body.testerKey !== 'right-key') return reply(403, { error: 'testerKey missing or wrong for this tester' });
    return reply(201, { ...SESSION, expiresAt: new Date(Date.now() + 2 * 3600e3).toISOString() });
  }
  if (req.url === `/api/tester-sessions/${SESSION.sessionId}/events`) return authed ? reply(204) : reply(401, { error: 'invalid or expired session' });
  if (req.url === `/api/tester-sessions/${SESSION.sessionId}/end`) return authed ? reply(204) : reply(401, { error: 'invalid or expired session' });
  if (req.url === '/api/reports') return authed ? reply(201, { reportId: 'r_mock1' }) : reply(401, { error: 'invalid or expired session' });
  reply(404, { error: 'not found' });
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
const apiUrl = `http://127.0.0.1:${api.address().port}`;

// ------------------------------------------------------------------ the example shop, built against the mock
process.env.QA_INIT_API_URL = apiUrl;
process.env.QA_INIT_CAMPAIGN_ID = 'c_mock1';
const TESTER_HOME = 'http://qa-init.invalid/test'; // only checked as a link target, never opened
process.env.QA_INIT_TESTER_HOME_URL = TESTER_HOME;
const { serve } = await import('../server.mjs');
const shop = await serve(0);
const shopUrl = `http://127.0.0.1:${shop.address().port}`;

const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
// Cloudflare Turnstile stub: the always-pass test key behaves like this; no network needed.
await ctx.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({
  contentType: 'text/javascript',
  body: `(()=>{let o;const pass=()=>setTimeout(()=>o.callback('XXXX.DUMMY.TOKEN.XXXX'),50);
    window.turnstile={render(el,opts){o=opts;el.textContent='Turnstile (test stub)';pass();return 'w1'},reset(){pass()},remove(){}};})();`,
}));
const page = await ctx.newPage();
const fetched = [];
page.on('request', (r) => fetched.push(r.url()));
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
const log = (...a) => console.log('-', ...a);
const apiCalls = (p) => calls.filter((c) => c.path.includes(p));
const shadowText = () => page.evaluate(() => document.getElementById('qa-init-root')?.shadowRoot?.textContent ?? '');

// 1. A normal visitor: nothing is recorded, sent or drawn, and rrweb is not even downloaded.
await page.goto(shopUrl);
await page.click('#add');
await page.waitForTimeout(6000);
assert.equal(calls.length, 0, 'no API calls without a session');
assert.equal(await page.locator('#qa-init-root').count(), 0, 'no UI without a session');
assert.ok(!fetched.some((u) => u.includes('/chunks/rrweb')), 'rrweb not loaded for normal visitors');
log('normal visitor: 0 API calls, no pill, rrweb chunk not downloaded');

// 2. /tester (default, no inAppSignIn). Sessions start on qa-init's site, which sends the tester here with a pass.
const turnstileRequests = () => fetched.filter((u) => u.startsWith('https://challenges.cloudflare.com/')).length;
const panel = () => page.locator('#qa-init-root .surf'); // Playwright locators pierce the open shadow root
await mkdir(out, { recursive: true });

// 2a. No pass, no session: only the "Start your session on qa-init" notice, linking to the tester home.
await page.goto(`${shopUrl}/tester`);
await page.getByRole('heading', { name: 'Start your session on qa-init' }).waitFor();
assert.equal(await page.getByRole('link', { name: 'Open qa-init' }).getAttribute('href'), TESTER_HOME);
assert.equal(await page.locator('#qa-tester-id').count(), 0, 'no sign-in form by default');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: new URL('tester-notice-390.png', out).pathname });
await page.setViewportSize({ width: 1280, height: 800 });
log('tester page without a pass:', JSON.stringify((await panel().textContent()).replace(/\s+/g, ' ')));

// 2b. A wrong pass: gone from the address bar, a plain message and a link back to qa-init.
await page.goto(`${shopUrl}/tester#qa-pass=pass_mock_wrong`);
await page.getByRole('alert').filter({ hasText: 'expired or was already used' }).waitFor();
assert.equal(page.url(), `${shopUrl}/tester`, 'the pass is removed from the address bar');
assert.equal(await page.getByRole('link', { name: 'Back to qa-init' }).getAttribute('href'), TESTER_HOME);
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: new URL('pass-refused-390.png', out).pathname });
await page.setViewportSize({ width: 1280, height: 800 });
log('wrong pass ->', JSON.stringify(await page.getByRole('alert').textContent()));

// 2c. The good pass: removed from the address bar before it is redeemed, then the session starts and the shop opens.
await page.goto(`${shopUrl}/tester?return=/#qa-pass=${GOOD_PASS}`);
await page.waitForFunction(() => location.pathname === '/tester' && location.hash === '' && location.search === '?return=/');
assert.ok(!page.url().includes(GOOD_PASS), 'pass not in the address bar while redeeming');
await page.waitForURL(`${shopUrl}/`);
const redeem = apiCalls('/redeem').at(-1);
assert.deepEqual(Object.keys(redeem.body).sort(), ['botd', 'campaignId', 'pass']);
assert.equal(redeem.body.campaignId, 'c_mock1');
assert.equal(redeem.body.pass, GOOD_PASS);
assert.equal(apiCalls('/api/tester-sessions').filter((c) => c.path === '/api/tester-sessions').length, 0, 'the package never starts a session itself');
await page.goBack(); // the history entry the pass came in on no longer holds it
assert.equal(page.url(), `${shopUrl}/tester?return=/`, 'no pass in the history entry either');
await page.getByRole('heading', { name: 'Your tester session is running' }).waitFor();
assert.equal(apiCalls('/redeem').length, 2, 'going back does not redeem again');
await page.goto(`${shopUrl}/`);
assert.equal(turnstileRequests(), 0, 'no Turnstile request on the tester page by default');
log('pass redeemed, body:', JSON.stringify({ ...redeem.body, pass: '(hidden)' }), '- fragment gone, 0 Turnstile requests');

// 3. Recording: the pill shows, the tester hits the planted checkout bug, then a full page load.
await page.getByRole('region', { name: 'qa-init tester session' }).waitFor();
assert.match(await shadowText(), /Recording/);
await page.fill('#coupon', 'WELCOME5');
for (let i = 0; i < 3; i++) await page.click('#add');
await page.click('#checkout');
await page.click('#nav-about');
await page.click('#nav-shop');
await page.waitForTimeout(6000); // one 5 s batch
await page.goto(`${shopUrl}/?from=e2e`); // a navigation: session must survive, seq must keep counting
await page.getByRole('region', { name: 'qa-init tester session' }).waitFor();
await page.click('#nav-news');
await page.fill('#email', 'tester@example.com');
await page.click('#subscribe');
await page.waitForTimeout(6000);

const batches = apiCalls('/events').map((c) => c.body).sort((a, b) => a.seq - b.seq);
const seqs = batches.map((b) => b.seq);
assert.ok(apiCalls('/events').every((c) => c.auth === `Bearer ${SESSION.token}`), 'every batch carries the Bearer session token');
assert.equal(new Set(seqs).size, seqs.length, 'seq never repeats across page loads');
const events = batches.flatMap((b) => b.events);
const consoleErrors = batches.flatMap((b) => b.consoleErrors);
const metas = events.filter((e) => e.type === 4).map((e) => new URL(e.data.href).pathname + new URL(e.data.href).search);
assert.ok(events.some((e) => e.type === 2), 'a full snapshot');
assert.ok(events.some((e) => e.type === 3 && e.data.source === 2 && e.data.type === 2), 'a click');
assert.ok(events.some((e) => e.type === 3 && e.data.source === 5), 'an input');
assert.ok(consoleErrors.some((m) => /rate/.test(m)), 'the checkout TypeError was captured');
log(`events: ${batches.length} batches, seq ${seqs.join(',')}, ${events.length} rrweb events, pages ${metas.join(' then ')}`);
log('console errors captured:', JSON.stringify(consoleErrors));

// The agent's own reader turns the events into a timeline (apps/agent/src/verify.mjs compactSession).
process.env.CLAUDE_ANTHROPIC_KEY ||= 'unused-in-this-check';
const { compactSession } = await import(new URL('apps/agent/src/verify.mjs', repo));
const timeline = compactSession(events, shopUrl);
console.log('  agent timeline:\n' + timeline.map((t, i) => `   ${i + 1}. ${t}`).join('\n'));
assert.ok(timeline.some((t) => t.startsWith('type "WELCOME5" into <input id="coupon"')), 'coupon typing is readable');
assert.equal(timeline.filter((t) => t.startsWith('click <button id="add"')).length, 3, 'all three add clicks are kept');
assert.ok(timeline.some((t) => t.startsWith('click <button id="checkout"')), 'checkout click is readable');
assert.ok(!timeline.some((t) => t.includes('unknown element')), 'nothing from the qa-init UI leaks into the timeline');

// 4. Report dialog: focus moves in, Tab stays in, Escape closes and returns focus; then a real submit.
const active = () => page.evaluate(() => {
  const sr = document.getElementById('qa-init-root').shadowRoot;
  const a = sr.activeElement; return a ? (a.id || a.textContent.trim()) : null;
});
await page.getByRole('button', { name: 'Report bug' }).click();
await page.getByRole('dialog', { name: 'Report a bug' }).waitFor();
assert.equal(await active(), 'qa-r-title', 'focus starts in the first field');
const seen = new Set();
for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); seen.add(await active()); }
assert.ok(![...seen].includes(null) && ![...seen].includes('Report bug'), `Tab stays in the dialog (${[...seen].join(', ')})`);
await page.keyboard.press('Shift+Tab');
assert.ok(await active(), 'Shift+Tab stays in the dialog');
assert.match(await shadowText(), /5 of 5 reports left/);
await page.keyboard.press('Escape');
assert.equal(await page.getByRole('dialog').count(), 0);
assert.equal(await active(), 'Report bug', 'focus returns to the pill');
log('dialog: focus trapped, Escape closes, focus returns to "Report bug"');

await page.setViewportSize({ width: 390, height: 844 });
await mkdir(out, { recursive: true });
const pillBox = await page.getByRole('region', { name: 'qa-init tester session' }).boundingBox();
assert.ok(pillBox.x >= 0 && pillBox.x + pillBox.width <= 390, `pill fits 390 px (x ${pillBox.x}, width ${pillBox.width})`);
await page.screenshot({ path: new URL('pill-390.png', out).pathname });
await page.getByRole('button', { name: 'Report bug' }).click();
await page.fill('#qa-r-title', 'Checkout breaks with a coupon and 3 items');
await page.fill('#qa-r-expected', 'A total and an order confirmation');
await page.fill('#qa-r-actual', 'No total shows and the button does nothing');
await page.screenshot({ path: new URL('dialog-390.png', out).pathname });
const eventsBefore = apiCalls('/events').length;
await page.getByRole('button', { name: 'Send to the agent' }).click();
await page.getByRole('heading', { name: 'Report sent' }).waitFor();
const rep = apiCalls('/api/reports').at(-1);
assert.equal(rep.auth, `Bearer ${SESSION.token}`);
assert.equal(rep.body.sessionId, SESSION.sessionId);
assert.equal(rep.body.title, 'Checkout breaks with a coupon and 3 items');
assert.equal(typeof rep.body.atTimestamp, 'number');
assert.ok(apiCalls('/events').length > eventsBefore, 'events were flushed before the report was sent');
assert.match(await shadowText(), /4 of 5 reports left/);
log('report body:', JSON.stringify(rep.body));
await page.getByRole('button', { name: 'Close' }).click();

// 4b. React StrictMode mounts, unmounts and mounts again: destroy() then init() must leave one working pill.
await page.evaluate(async () => {
  const [{ init }, { default: config }] = await Promise.all([import('/qa-init/index.js'), import('/qa-init.config.js')]);
  init(config).destroy();
  init(config);
});
await page.getByRole('region', { name: 'qa-init tester session' }).waitFor();
assert.equal(await page.locator('#qa-init-root').count(), 1, 'one host after destroy + init');
log('destroy() then init(): one host, pill back');

// 5. Host CSS cannot break the package UI.
await page.addStyleTag({ content: '*{color:red!important;font-size:40px!important} button{display:none!important} div{opacity:0!important}' });
const reportVisible = await page.getByRole('button', { name: 'Report bug' }).isVisible();
const fontSize = await page.evaluate(() => getComputedStyle(document.getElementById('qa-init-root').shadowRoot.querySelector('.pill')).fontSize);
assert.ok(reportVisible, 'pill buttons stay visible under hostile host CSS');
log(`hostile host CSS: pill still visible, font-size ${fontSize}`);

// 6. End session: confirm, the API is told, storage is cleared, and nothing records after a reload.
await page.getByRole('button', { name: 'End session' }).click();
await page.getByRole('button', { name: 'Keep recording' }).waitFor();
await page.getByRole('button', { name: 'End session' }).click();
await page.getByRole('status').filter({ hasText: 'Session ended' }).waitFor();
assert.equal(apiCalls('/end').length, 1);
assert.equal(apiCalls('/end')[0].auth, `Bearer ${SESSION.token}`);
assert.equal(await page.evaluate(() => sessionStorage.getItem('qa-init:session')), null);
const before = calls.length;
await page.goto(`${shopUrl}/`);
await page.click('#add');
await page.waitForTimeout(6000);
assert.equal(calls.length, before, 'no API calls after the session ended');
assert.equal(await page.locator('#qa-init-root').count(), 0);
log('end session: POST /end sent, storage cleared, no recording after reload');

// 7. Expiry: the recorder stops and the tester is told, with no further calls.
const plant = (s) => page.evaluate((v) => sessionStorage.setItem('qa-init:session', JSON.stringify(v)), {
  campaignId: 'c_mock1', apiUrl, startedAt: Date.now(), reportsUsed: 0, ...s });
await plant({ ...SESSION, expiresAt: new Date(Date.now() + 2500).toISOString() });
await page.goto(`${shopUrl}/`);
await page.getByRole('region', { name: 'qa-init tester session' }).waitFor();
await page.getByRole('status').filter({ hasText: 'Your session expired' }).waitFor({ timeout: 8000 });
assert.equal(await page.evaluate(() => sessionStorage.getItem('qa-init:session')), null);
log('expiry: pill says "Your session expired", storage cleared');

// 8. The API says the session is gone (401 on a batch): recording stops and the tester is told.
await plant({ sessionId: SESSION.sessionId, token: 'revoked', expiresAt: new Date(Date.now() + 3600e3).toISOString() });
await page.goto(`${shopUrl}/`);
await page.click('#add');
await page.getByRole('status').filter({ hasText: 'ended or expired' }).waitFor({ timeout: 9000 });
const after401 = calls.length;
await page.click('#add');
await page.waitForTimeout(6000);
assert.equal(calls.length, after401, 'no batches after a 401');
log('401 on events: recording stopped, pill says the session ended or expired');

// 9. inAppSignIn: true keeps the old form: wrong key shows a plain message, right key starts the session.
await page.route(`${shopUrl}/qa-init.config.js`, async (route) => {
  const body = (await (await route.fetch()).text()).replace('export default {', 'export default {\n  "inAppSignIn": true,');
  await route.fulfill({ contentType: 'text/javascript', body });
});
await page.goto(`${shopUrl}/tester`);
await page.locator('#qa-tester-id').waitFor();
await page.waitForFunction(() => document.querySelector('[slot="turnstile"]')?.textContent.includes('Turnstile'));
assert.ok(turnstileRequests() > 0, 'Turnstile loads with inAppSignIn');
await page.fill('#qa-tester-id', 't_mock1');
await page.fill('#qa-tester-key', 'wrong-key');
await page.getByRole('button', { name: 'Start session' }).click();
await page.getByRole('alert').filter({ hasText: 'tester key does not match' }).waitFor();
log('inAppSignIn wrong key ->', JSON.stringify(await page.getByRole('alert').textContent()));
await page.waitForTimeout(100); // Turnstile stub hands out a fresh token after reset
await page.fill('#qa-tester-key', 'right-key');
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: new URL('signin-390.png', out).pathname });
await page.setViewportSize({ width: 1280, height: 800 });
await Promise.all([page.waitForURL(`${shopUrl}/`), page.getByRole('button', { name: 'Start session' }).click()]);
const start = apiCalls('/api/tester-sessions').filter((c) => c.path === '/api/tester-sessions').at(-1);
assert.deepEqual(Object.keys(start.body).sort(), ['botd', 'campaignId', 'testerId', 'testerKey', 'turnstileToken']);
assert.equal(start.body.campaignId, 'c_mock1');
assert.equal(start.body.turnstileToken, 'XXXX.DUMMY.TOKEN.XXXX');
await page.getByRole('region', { name: 'qa-init tester session' }).waitFor();
log('inAppSignIn session start body:', JSON.stringify({ ...start.body, testerKey: '(hidden)' }), '- pill showing');

assert.deepEqual(pageErrors.filter((m) => !/rate/.test(m)), [], 'no page errors other than the planted bug');
console.log(`\nall checks passed (${calls.length} mock API calls). Screenshots: ${out.pathname}`);
await browser.close(); shop.close(); api.close();
