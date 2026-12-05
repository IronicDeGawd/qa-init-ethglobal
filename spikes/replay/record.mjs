// Spike step 1: simulate a tester session and record it with rrweb.
// Output: out/session.json (rrweb events + console errors seen by the tester).
import { chromium } from 'playwright';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { serve } from './server.mjs';

const rrwebSrc = await readFile(new URL('./node_modules/rrweb/dist/rrweb.umd.cjs', import.meta.url), 'utf8');
const server = await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const page = await browser.newPage();

const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(String(e.message)));

await page.goto('http://127.0.0.1:4173/');
// Like our SDK would: load the recorder on the page, then start recording.
await page.addScriptTag({ content: rrwebSrc });
await page.evaluate(() => { window.__events = []; rrweb.record({ emit: (e) => window.__events.push(e) }); });

// Human-ish tester actions with pauses.
const pause = (ms) => page.waitForTimeout(ms);
await page.fill('#coupon', 'WELCOME5'); await pause(400);
for (let i = 0; i < 3; i++) { await page.click('#add'); await pause(250); }
await page.click('#checkout'); await pause(500);

const events = await page.evaluate(() => window.__events);
await mkdir(new URL('./out/', import.meta.url), { recursive: true });
await writeFile(new URL('./out/session.json', import.meta.url),
  JSON.stringify({ url: 'http://127.0.0.1:4173/', events, consoleErrors }, null, 2));
console.log(`recorded ${events.length} events, tester saw errors:`, consoleErrors);
await browser.close(); server.close();
