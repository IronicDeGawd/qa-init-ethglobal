// Verify one bug report: Sonnet turns the tester's rrweb session into replay steps,
// the agent replays them in its own browser on the normal app URL (never /tester),
// Haiku judges REPRODUCED / NOT_REPRODUCED / INCONCLUSIVE and the severity.
import { ask, json } from './llm.mjs';

const TESTER_PATH = /^\/tester(\/|$)/;
const MAX_STEPS = 40;

/** rrweb events -> readable action timeline (navigations, clicks, typed values). */
export function compactSession(events, appUrl) {
  let nodes = new Map();
  const walk = (n, parent) => {
    if (!n) return;
    const rec = { tag: n.tagName, attrs: { ...(n.attributes || {}) }, text: '', parent };
    nodes.set(n.id, rec);
    for (const c of n.childNodes || []) {
      if (c.type === 3 && rec.tag) rec.text += (c.textContent || '').trim() + ' ';
      walk(c, n.id);
    }
  };
  const describe = (id) => {
    const r = nodes.get(id); if (!r) return 'unknown element';
    const attrs = Object.entries(r.attrs).filter(([k]) => !['style', 'class'].includes(k) || k === 'class')
      .map(([k, v]) => ` ${k}="${String(v).slice(0, 60)}"`).join('');
    const label = ['input', 'select', 'textarea'].includes(r.tag) ? nodes.get(r.parent)?.text.trim() : '';
    return `<${r.tag}${attrs}>${r.text.trim().slice(0, 60)}${label ? ` (inside "${label.slice(0, 40)}")` : ''}`;
  };
  const timeline = [];
  let onTester = false;
  for (const e of events) {
    if (e.type === 4 && e.data?.href) { // meta: page load / navigation
      const u = new URL(e.data.href, appUrl);
      onTester = TESTER_PATH.test(u.pathname);
      if (!onTester) timeline.push(`navigate ${u.pathname}${u.search}`);
    } else if (e.type === 2) { nodes = new Map(); walk(e.data.node, null); }
    else if (e.type === 3) {
      const d = e.data;
      if (d.source === 0) for (const a of d.adds || []) walk(a.node, a.parentId); // DOM added later
      if (onTester) continue; // skip the qa-init sign-in page entirely
      if (d.source === 2 && d.type === 2) timeline.push(`click ${describe(d.id)}`);
      if (d.source === 5) timeline.push(`${d.isChecked !== undefined && typeof d.text !== 'string' ? 'toggle' : `type "${String(d.text).slice(0, 80)}" into`} ${describe(d.id)}`);
    }
  }
  // Keep only the final value of consecutive keystrokes into the same field; keep every click.
  return timeline.filter((t, i) => !(t.startsWith('type') && timeline[i + 1]?.startsWith('type')
    && timeline[i + 1].split(' into ')[1] === t.split(' into ')[1]));
}

async function replay(browser, appUrl, steps) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = []; const failedRequests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 500) failedRequests.push(`${r.status()} ${r.url()}`); });
  page.on('requestfailed', (r) => failedRequests.push(`failed ${r.url()}`));
  const runLog = [];
  try {
    await page.goto(appUrl, { timeout: 15000 });
    for (const s of steps.slice(0, MAX_STEPS)) {
      try {
        if (s.action === 'goto') {
          const u = new URL(s.url || '/', appUrl);
          if (u.origin !== new URL(appUrl).origin || TESTER_PATH.test(u.pathname)) throw new Error('outside app or /tester');
          await page.goto(u.href, { timeout: 15000 });
        } else if (s.action === 'click') await page.locator(s.selector).first().click({ timeout: 4000 });
        else if (s.action === 'fill') await page.locator(s.selector).first().fill(String(s.value ?? ''), { timeout: 4000 });
        else if (s.action === 'select') await page.locator(s.selector).first().selectOption(String(s.value ?? ''), { timeout: 4000 });
        else if (s.action === 'press') await page.keyboard.press(String(s.value || 'Enter'));
        else throw new Error(`unknown action ${s.action}`);
        runLog.push(`ok: ${s.action} ${s.selector ?? s.url ?? ''}${s.value !== undefined ? ` value="${s.value}"` : ''}`);
      } catch (e) { runLog.push(`FAILED: ${s.action} ${s.selector ?? s.url ?? ''} -> ${e.message.split('\n')[0]}`); }
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(500);
    const visible = (await page.locator('body').innerText().catch(() => '')).slice(0, 2000);
    const fields = await page.$$eval('input,select,textarea', (els) => els.slice(0, 30).map((e) => ({
      name: e.name || e.id || e.placeholder || e.tagName.toLowerCase(), value: e.type === 'password' ? '***' : e.value })));
    const screenshot = (await page.screenshot({ type: 'png' }).catch(() => null))?.toString('base64') ?? null;
    return { runLog, errors, failedRequests, visible, fields, finalUrl: page.url(), screenshot };
  } finally { await ctx.close(); }
}

/**
 * @returns {{verdict, severity?, reason, evidence, llmCostUsd}}
 */
export async function verifyReport({ browser, appUrl, events, consoleErrors = [], failedRequests = [], report }) {
  const timeline = compactSession(events, appUrl);
  if (!timeline.length) {
    return { verdict: 'INCONCLUSIVE', reason: 'No recorded actions outside the sign-in page.', evidence: { timeline }, llmCostUsd: 0 };
  }
  const bug = `Title: ${report.title}\nExpected: ${report.expected || '(not given)'}\nActual: ${report.actual}`;

  // 1. Sonnet: session -> replay steps
  const plan = await ask('strong',
    'You turn a recorded tester session into Playwright replay steps so an agent can try to reproduce a reported bug. '
    + 'Keep every action in order, including repeated clicks. Paths are relative to the app URL. '
    + 'Allowed selectors only: #id, role=button[name="..."], role=link[name="..."], text="...", or CSS attribute selectors like input[placeholder="..."] or input[name="..."]. '
    + 'Reply with JSON only.',
    `App URL: ${appUrl}\nBug report:\n${bug}\nErrors the tester's browser logged: ${JSON.stringify(consoleErrors.slice(0, 10))}\n`
    + `Recorded actions in order:\n${timeline.slice(0, 120).map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n`
    + 'Return {"steps":[{"action":"goto"|"click"|"fill"|"select"|"press","selector":"...","url":"/path","value":"..."}],"expect":"what the agent should observe if the bug is real"}',
    2000);
  const { steps = [], expect = '' } = json(plan.text);

  // 2. Replay in the agent's own browser on the normal URL
  const { screenshot, ...seen } = await replay(browser, appUrl, steps);

  // 3. Haiku: verdict + severity from the agent's own observations
  const judge = await ask('fast',
    'You are a strict bug verifier. The agent replayed the tester\'s recorded session in its own browser. Decide only from what the agent observed. '
    + 'REPRODUCED: the reported symptom clearly appeared in the agent\'s run. '
    + 'NOT_REPRODUCED: the replay steps ran and the reported symptom did not appear (the app behaved as expected). '
    + 'INCONCLUSIVE: key replay steps failed, or the evidence cannot show the symptom either way. '
    + 'Severity (only when REPRODUCED): high = crash, data loss, payment/checkout/auth broken, or security; medium = a feature is broken but there is a workaround; low = cosmetic or minor. '
    + 'Reply with JSON only.',
    `Bug report:\n${bug}\nExpected if real: ${expect}\nErrors the tester saw: ${JSON.stringify(consoleErrors.slice(0, 10))}\n`
    + `Replay log:\n${seen.runLog.join('\n')}\nErrors the agent saw: ${JSON.stringify(seen.errors.slice(0, 10))}\n`
    + `Failed requests the agent saw: ${JSON.stringify(seen.failedRequests.slice(0, 10))}\nForm fields after replay: ${JSON.stringify(seen.fields)}\n`
    + `Final URL: ${seen.finalUrl}\nVisible page text after replay:\n${seen.visible}\n\n`
    + 'Return {"verdict":"REPRODUCED"|"NOT_REPRODUCED"|"INCONCLUSIVE","severity":"low"|"medium"|"high"|null,"reason":"one short sentence"}',
    800);
  const v = json(judge.text);
  const verdict = ['REPRODUCED', 'NOT_REPRODUCED', 'INCONCLUSIVE'].includes(v.verdict) ? v.verdict : 'INCONCLUSIVE';
  const severity = verdict === 'REPRODUCED' ? (['low', 'medium', 'high'].includes(v.severity) ? v.severity : 'low') : undefined;
  return {
    verdict, severity, reason: String(v.reason || '').slice(0, 300),
    evidence: { timeline: timeline.slice(0, 60), steps, expect, ...seen, visible: seen.visible.slice(0, 600), testerErrors: consoleErrors.slice(0, 10),
      models: [plan.model, judge.model] },
    screenshot, expect,
    llmCostUsd: plan.costUsd + judge.costUsd,
  };
}

/** Is this verified bug the same as one already paid in the campaign? */
export async function findDuplicate(report, expect, priors) {
  if (!priors.length) return { duplicateOf: null, costUsd: 0 };
  const r = await ask('fast',
    'You decide whether a newly verified bug is the same underlying bug as one already paid for in this campaign. Same bug = same root cause and same symptom, even if worded differently or reached by slightly different steps. Reply with JSON only.',
    `New bug:\nTitle: ${report.title}\nActual: ${report.actual}\nObserved: ${expect}\n\nAlready paid:\n${priors.map((p) => `[${p.id}] ${p.title} — ${p.actual} — ${p.reason ?? ''}`).join('\n')}\n\nReturn {"duplicateOf":"<id>"|null,"reason":"one short sentence"}`,
    300);
  const v = json(r.text);
  return { duplicateOf: priors.some((p) => p.id === v.duplicateOf) ? v.duplicateOf : null, reason: v.reason, costUsd: r.costUsd };
}

/** Paid-session check: did the tester genuinely explore the app (not idle, not click-spam)? */
export async function reviewSession(events, appUrl) {
  const timeline = compactSession(events, appUrl);
  const ts = events.map((e) => e.timestamp).filter(Boolean);
  const seconds = ts.length ? (Math.max(...ts) - Math.min(...ts)) / 1000 : 0;
  const distinct = new Set(timeline).size;
  if (timeline.length < 10 || seconds < 60 || distinct < 6) {
    return { accepted: false, reason: `too little activity (${timeline.length} actions, ${distinct} distinct, ${Math.round(seconds)}s)`, costUsd: 0, stats: { actions: timeline.length, distinct, seconds } };
  }
  const r = await ask('fast',
    'You review a tester session on a web app for a small participation payout. Accept if it looks like genuine exploration (varied pages, forms, flows). Reject if it is idle, repetitive click-spam, or scripted noise. Reply with JSON only.',
    `App: ${appUrl}\nDuration: ${Math.round(seconds)}s\nActions:\n${timeline.slice(0, 80).map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\nReturn {"accepted":true|false,"reason":"one short sentence"}`,
    300);
  const v = json(r.text);
  return { accepted: v.accepted === true, reason: String(v.reason || ''), costUsd: r.costUsd, stats: { actions: timeline.length, distinct, seconds } };
}
