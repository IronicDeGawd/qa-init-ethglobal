// Phase 0 LLM spike: given a tester's bug report + recorded session,
// Sonnet writes replay steps WITHOUT element ids, the agent replays them,
// and Haiku judges REPRODUCED / NOT_REPRODUCED / INCONCLUSIVE from what the agent saw.
// Usage: node verify.mjs "<bug report>"
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { ask, json } from './llm.mjs';
import { serve } from '../replay/server.mjs';

const report = process.argv[2] || 'With a coupon code and 3 items, Checkout shows no total and the page throws an error.';
const session = JSON.parse(await readFile(new URL('../replay/out/session.json', import.meta.url), 'utf8'));

// --- Compact the rrweb session: describe elements by tag/label/text, never by id.
const nodes = new Map();
function walk(n, parent) {
  const rec = { tag: n.tagName, attrs: { ...(n.attributes || {}) }, text: '', parent };
  delete rec.attrs.id; // simulate an app without stable ids
  nodes.set(n.id, rec);
  for (const c of n.childNodes || []) {
    if (c.type === 3 && rec.tag) rec.text += c.textContent.trim() + ' ';
    walk(c, n.id);
  }
}
session.events.filter((e) => e.type === 2).forEach((e) => walk(e.data.node, null));
const describe = (id) => {
  const r = nodes.get(id); if (!r) return 'unknown';
  const label = r.tag === 'input' ? nodes.get(r.parent)?.text.trim() : '';
  return `<${r.tag}${Object.entries(r.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${r.text.trim()}${label ? ` (inside label "${label}")` : ''}`;
};
const timeline = [];
for (const e of session.events) {
  if (e.type !== 3) continue;
  const d = e.data;
  if (d.source === 2 && d.type === 2) timeline.push(`click ${describe(d.id)}`);
  if (d.source === 5) timeline.push(`type "${d.text}" into ${describe(d.id)}`);
}
// Merge consecutive keystrokes into the same field (keep the final value); keep every click.
const compact = timeline.filter((t, i) => !(t.startsWith('type') && timeline[i + 1]?.startsWith('type') && timeline[i + 1].split(' into ')[1] === t.split(' into ')[1]));

// --- 1. Sonnet: session -> Playwright steps
const plan = await ask('strong',
  'You turn a recorded tester session into Playwright replay steps. Never use element ids. Keep every action, including repeated clicks. Allowed selectors only: role=button[name="..."], text="...", or CSS attribute selectors such as input[placeholder="..."] (no #ids). Reply with JSON only.',
  `URL: ${session.url}\nBug report: ${report}\nRecorded actions in order:\n${compact.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nReturn {"steps":[{"action":"goto"|"click"|"fill","selector":"...","value":"..."}],"expect":"what the agent should observe if the bug is real"}`);
const { steps, expect } = json(plan.text);
console.log(`Sonnet planned ${steps.length} steps in ${plan.ms} ms ($${plan.costUsd.toFixed(4)})`);
steps.forEach((s) => console.log(`  ${s.action} ${s.selector ?? s.url ?? ''}${s.value ? ' = ' + s.value : ''}`));

// --- 2. Agent replays in its own browser on the normal URL
const server = await serve(4173);
const browser = await chromium.launch({ args: ['--no-proxy-server'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const runLog = [];
await page.goto(session.url);
for (const s of steps) {
  try {
    if (s.action === 'goto') await page.goto(s.url || session.url);
    if (s.action === 'click') await page.locator(s.selector).first().click({ timeout: 3000 });
    if (s.action === 'fill') await page.locator(s.selector).first().fill(s.value ?? '', { timeout: 3000 });
    runLog.push(`ok: ${s.action} ${s.selector ?? ''}${s.action === 'fill' ? ` value="${s.value}"` : ''}`);
  } catch (e) { runLog.push(`FAILED: ${s.action} ${s.selector} -> ${e.message.split('\n')[0]}`); }
  await page.waitForTimeout(100);
}
const visible = (await page.locator('body').innerText()).slice(0, 1500);
const fields = await page.$$eval('input', (els) => els.map((e) => ({ placeholder: e.placeholder, value: e.value })));
await browser.close(); server.close();

// --- 3. Haiku: judge from the agent's own observations only
const judge = await ask('fast',
  'You are a strict verifier. The agent replayed the tester\'s own recorded session in its own browser. Decide only from what the agent observed. REPRODUCED: the reported symptom clearly appeared. NOT_REPRODUCED: the replay ran and the reported symptom did not appear. INCONCLUSIVE: replay steps failed to run, or the evidence cannot show the symptom either way. Reply with JSON only.',
  `Bug report: ${report}\nExpected if real: ${expect}\nReplay log:\n${runLog.join('\n')}\nErrors the agent saw: ${JSON.stringify(errors)}\nForm fields after replay: ${JSON.stringify(fields)}\nVisible page text after replay:\n${visible}\n\nReturn {"verdict":"REPRODUCED"|"NOT_REPRODUCED"|"INCONCLUSIVE","reason":"one short sentence"}`, 800);
const verdict = json(judge.text);
console.log(`Haiku verdict in ${judge.ms} ms ($${judge.costUsd.toFixed(4)}):`, verdict);
console.log(`Total LLM spend so far: $${judge.totalUsd.toFixed(4)} of $${process.env.LLM_BUDGET_USD || 50}`);
