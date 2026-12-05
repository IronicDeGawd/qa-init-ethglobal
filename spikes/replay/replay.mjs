// Spike step 3: the agent replays the steps in a fresh browser on the normal URL
// and decides REPRODUCED / NOT REPRODUCED from what it observes itself.
import { chromium } from 'playwright';
import { readFile, writeFile } from 'node:fs/promises';
import { serve } from './server.mjs';

let steps = JSON.parse(await readFile(new URL('./out/steps.json', import.meta.url), 'utf8'));
const session = JSON.parse(await readFile(new URL('./out/session.json', import.meta.url), 'utf8'));
// What the tester's own session showed; the agent must see the same thing itself.
const expected = session.consoleErrors;
// --control: drop the coupon step, the bug should NOT appear (guards against false positives).
if (process.argv.includes('--control')) steps = steps.filter((s) => s.action !== 'fill');

const server = await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const page = await browser.newPage();
const observed = [];
page.on('pageerror', (e) => observed.push(String(e.message)));
page.on('console', (m) => { if (m.type() === 'error') observed.push(m.text()); });

for (const s of steps) {
  if (s.action === 'goto') await page.goto(s.url);
  if (s.action === 'click') await page.click(s.selector);
  if (s.action === 'fill') await page.fill(s.selector, s.value);
  await page.waitForTimeout(100);
}
await page.screenshot({ path: new URL('./out/evidence.png', import.meta.url).pathname });

const reproduced = expected.length > 0 && expected.every((x) => observed.includes(x));
const verdict = { verdict: reproduced ? 'REPRODUCED' : 'NOT_REPRODUCED', observed, steps: steps.length };
await writeFile(new URL('./out/verdict.json', import.meta.url), JSON.stringify(verdict, null, 2));
console.log(verdict);
await browser.close(); server.close();
