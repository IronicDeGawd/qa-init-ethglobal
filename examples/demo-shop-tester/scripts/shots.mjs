// Screenshots of every screen the tester package draws, on the demo shop, against a local mock API:
// sign-in (plus its error), the pill, the report dialog, the sent state, the end confirmation, the /tester notice
// during a session and the ended message. Each at 1280 and 390 px wide, on the normal shop and with the shop forced
// dark. Never touches the live API.
//   corepack pnpm --filter qa-init build && node examples/demo-shop-tester/scripts/shots.mjs [out-dir]
// Default out-dir: examples/demo-shop-tester/e2e-out/shots/ (git-ignored).
import http from 'node:http';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const repo = new URL('../../../', import.meta.url);
const out = path.resolve(process.argv[2] || new URL('../e2e-out/shots/', import.meta.url).pathname);
const { chromium } = createRequire(new URL('apps/agent/package.json', repo))('playwright');

const SESSION = { sessionId: 's_mock1', token: 'tok_mock_secret' };
const api = http.createServer(async (req, res) => {
  const cors = { 'access-control-allow-origin': req.headers.origin || '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'POST, GET, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  const reply = (status, data) => { res.writeHead(status, { ...cors, ...(data ? { 'content-type': 'application/json' } : {}) }); res.end(data ? JSON.stringify(data) : undefined); };
  if (req.url === '/api/tester-sessions') {
    if (body.testerKey !== 'right-key') return reply(403, { error: 'testerKey missing or wrong for this tester' });
    return reply(201, { ...SESSION, expiresAt: new Date(Date.now() + 2 * 3600e3).toISOString() });
  }
  if (req.url === '/api/reports') return reply(201, { reportId: 'r_mock1' });
  reply(204);
});
await new Promise((r) => api.listen(0, '127.0.0.1', r));
process.env.QA_INIT_API_URL = `http://127.0.0.1:${api.address().port}`;
process.env.QA_INIT_CAMPAIGN_ID = 'c_mock1';
const { serve } = await import('../server.mjs');
const shop = await serve(0);
const shopUrl = `http://127.0.0.1:${shop.address().port}`;

const DARK = 'html,body{background:#0E0F13!important;color:#E6E7EA!important} a{color:#8FA0FF!important}';
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
await mkdir(out, { recursive: true });

for (const theme of ['light', 'dark']) {
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h } });
    if (theme === 'dark') {
      await ctx.addInitScript((css) => document.addEventListener('DOMContentLoaded', () => {
        const s = document.createElement('style'); s.textContent = css; document.head.append(s);
      }), DARK);
    }
    await ctx.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `(()=>{let o;const pass=()=>setTimeout(()=>o.callback('XXXX.DUMMY.TOKEN.XXXX'),50);
        window.turnstile={render(el,opts){o=opts;el.textContent='Turnstile (test stub)';pass();return 'w1'},reset(){pass()},remove(){}};})();`,
    }));
    const page = await ctx.newPage();
    const shot = (name) => page.screenshot({ path: path.join(out, `${name}-${theme}-${w}.png`) });

    await page.goto(`${shopUrl}/tester`);
    await page.locator('#qa-tester-id').waitFor();
    await page.waitForFunction(() => document.querySelector('[slot="turnstile"]')?.textContent.includes('Turnstile'));
    await page.fill('#qa-tester-id', 't_3f9a61c2');
    await page.fill('#qa-tester-key', 'wrong-key');
    await page.waitForTimeout(150);
    await shot('1-signin');
    await page.getByRole('button', { name: 'Start session' }).click();
    await page.getByRole('alert').filter({ hasText: 'tester key' }).waitFor();
    await shot('1b-signin-error');
    await page.waitForTimeout(150);
    await page.fill('#qa-tester-key', 'right-key');
    await Promise.all([page.waitForURL(`${shopUrl}/`), page.getByRole('button', { name: 'Start session' }).click()]);

    await page.getByRole('region', { name: 'qa-init tester session' }).waitFor();
    await page.fill('#coupon', 'WELCOME5');
    await page.waitForTimeout(1200);
    await shot('2-pill');
    await page.getByRole('button', { name: 'Report bug' }).click();
    await page.fill('#qa-r-title', 'Checkout breaks with a coupon and 3 items');
    await page.fill('#qa-r-expected', 'A total and an order confirmation');
    await page.fill('#qa-r-actual', 'No total shows and the button does nothing');
    await shot('3-dialog');
    await page.getByRole('button', { name: 'Send to the agent' }).click();
    await page.getByRole('heading', { name: 'Report sent' }).waitFor();
    await shot('4-sent');
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'End session' }).click();
    await page.getByRole('button', { name: 'Keep recording' }).waitFor();
    await shot('5-confirm-end');
    await page.getByRole('button', { name: 'Keep recording' }).click();

    await page.goto(`${shopUrl}/tester`);
    await page.getByRole('region', { name: 'Your tester session is running' }).waitFor();
    await shot('6-tester-notice');
    await page.goto(`${shopUrl}/`);
    await page.getByRole('button', { name: 'End session' }).click();
    await page.getByRole('button', { name: 'End session' }).click();
    await page.getByRole('status').filter({ hasText: 'Session ended' }).waitFor();
    await shot('7-ended');
    await ctx.close();
    console.log(`- ${theme} ${w}px done`);
  }
}
console.log(`screenshots: ${out}`);
await browser.close(); shop.close(); api.close();
