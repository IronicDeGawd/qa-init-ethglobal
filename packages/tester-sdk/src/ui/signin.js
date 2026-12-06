// The /tester page. Default: testers start the session on qa-init's own site, which sends them back here with a
// one-time pass in the fragment (mountRedeem); without a pass this page only points to qa-init (mountStartNotice).
// With inAppSignIn: tester ID, tester key, Cloudflare Turnstile, a BotD check and the consent note, then
// POST /api/tester-sessions (mountSignIn). Nothing is recorded on this page.
import { h, getHost, strip } from './dom.js';
import { startSession, redeemPass } from '../api.js';
import { messageFor } from '../core/errors.js';
import { newSession, saveSession } from '../core/session.js';

const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let turnstileReady = null;

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  turnstileReady ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = TURNSTILE_SRC; s.async = true; s.defer = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile missing')));
    s.onerror = () => { turnstileReady = null; reject(new Error('turnstile blocked')); };
    document.head.append(s);
  });
  return turnstileReady;
}

/** BotD runs fully in the browser (monitoring ping off). If it cannot run, the API gets { bot: false, skipped: true }. */
async function botCheck() {
  try {
    const { load } = await import('@fingerprintjs/botd');
    const d = await load({ monitoring: false });
    const r = d.detect();
    return r.bot ? { bot: true, botKind: r.botKind } : { bot: false };
  } catch (e) {
    return { bot: false, skipped: true, reason: String(e?.message || e).slice(0, 120) };
  }
}

/** Only same-site paths are allowed as the place to go after sign-in. */
export function safeReturnPath(value, fallback = '/') {
  const v = String(value || '');
  return v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v : fallback;
}

export function mountSignIn(cfg, storage) {
  const { host, root } = getHost();
  const botd = botCheck();
  let token = null, widgetId = null, busy = false;

  const err = h('div', { class: 'alert', role: 'alert', 'aria-live': 'assertive' });
  const id = h('input', { id: 'qa-tester-id', class: 'mono', name: 'testerId', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', required: true, placeholder: 't_3f9a61c2' });
  const key = h('input', { id: 'qa-tester-key', class: 'mono', name: 'testerKey', type: 'password', autocomplete: 'off', required: true });
  const turnStatus = h('span', { class: 'hint' }, 'Loading the bot check from Cloudflare.');
  const submit = h('button', { class: 'btn', type: 'submit' }, 'Start session');

  // Turnstile renders in the page's own DOM (it does not support shadow roots) and is shown through a slot.
  const slotted = h('div', { slot: 'turnstile' });
  host.append(slotted);
  const turn = h('div', { class: 'turn' }, h('slot', { name: 'turnstile' }), turnStatus);

  const bond = h('span', { class: 'warn' }, 'The bond is a 0.50 USDC deposit; a report the agent cannot reproduce costs 0.10 USDC of it.');
  const register = cfg.testerHomeUrl
    ? h('p', { class: 'hint' }, 'No tester ID yet? ', h('a', { class: 'link', href: cfg.testerHomeUrl, target: '_blank', rel: 'noopener' }, 'Get one and stake the bond'),
      '. ', bond)
    : h('p', { class: 'hint' }, 'No tester ID yet? Register on the qa-init tester page and stake the bond first. ', bond);

  const form = h('form', { class: 'surf', 'aria-labelledby': 'qa-signin-title', novalidate: true },
    strip('Tester session', 'Sign in'),
    h('div', { class: 'body' },
      h('h2', { id: 'qa-signin-title' }, 'Start a tester session'),
      h('p', {}, 'Only this session is recorded: your clicks, typing and errors on this site. Passwords are hidden, and normal visitors are never recorded.'),
      h('label', { for: 'qa-tester-id' }, 'Tester ID', id),
      h('label', { for: 'qa-tester-key' }, 'Tester key', key),
      turn,
      err,
      submit),
    h('div', { class: 'foot' }, register),
  );
  const page = h('div', { class: 'page' }, form);
  root.append(page);
  id.focus();

  loadTurnstile().then((ts) => {
    widgetId = ts.render(slotted, {
      sitekey: cfg.turnstileSiteKey,
      callback: (t) => { token = t; turnStatus.textContent = 'Bot check passed.'; },
      'expired-callback': () => { token = null; turnStatus.textContent = 'The bot check expired. Tick it again.'; },
      'error-callback': () => { token = null; turnStatus.textContent = 'The bot check could not run. Reload the page to try again.'; },
    });
    turnStatus.textContent = 'Bot check by Cloudflare Turnstile.';
  }).catch(() => {
    turnStatus.textContent = 'The bot check could not load. Allow challenges.cloudflare.com (an ad blocker may stop it), then reload.';
  });

  const resetTurnstile = () => {
    token = null;
    if (window.turnstile && widgetId != null) { try { window.turnstile.reset(widgetId); } catch { /* widget already gone */ } }
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    err.textContent = '';
    const testerId = id.value.trim(), testerKey = key.value.trim();
    if (!testerId || !testerKey) { err.textContent = 'Enter your tester ID and tester key.'; (testerId ? key : id).focus(); return; }
    if (!token) { err.textContent = 'Finish the bot check first.'; return; }
    busy = true; submit.disabled = true; submit.textContent = 'Starting session';
    const r = await startSession(cfg.apiUrl, { campaignId: cfg.campaignId, testerId, testerKey, turnstileToken: token, botd: await botd });
    if (r.ok && r.data?.sessionId && r.data?.token) {
      saveSession(storage, newSession(r.data, { campaignId: cfg.campaignId, apiUrl: cfg.apiUrl }));
      submit.textContent = 'Session started';
      const back = safeReturnPath(new URLSearchParams(location.search).get('return'), cfg.returnTo);
      location.assign(back);
      return;
    }
    busy = false; submit.disabled = false; submit.textContent = 'Start session';
    resetTurnstile(); // a Turnstile token works once
    err.textContent = messageFor(r.ok ? { status: 500, error: 'no session in response' } : r, 'start');
  });

  return () => { page.remove(); slotted.remove(); if (window.turnstile && widgetId != null) { try { window.turnstile.remove(widgetId); } catch { /* gone */ } } };
}

const qaInitLink = (cfg, text) => (cfg.testerHomeUrl ? h('a', { class: 'btn', href: cfg.testerHomeUrl }, text) : null);

/** Default /tester page without a pass or a session: no form, no Turnstile, just where to start. */
export function mountStartNotice(cfg) {
  const { root } = getHost();
  const page = h('div', { class: 'page' },
    h('div', { class: 'surf', role: 'region', 'aria-labelledby': 'qa-start-title' },
      strip('Tester session', 'Not started'),
      h('div', { class: 'body' },
        h('h2', { id: 'qa-start-title' }, 'Start your session on qa-init'),
        h('p', {}, 'Testers start sessions on the qa-init tester page: pick this app\'s campaign and press "Start session". It brings you back here, signed in.'),
        qaInitLink(cfg, 'Open qa-init'))));
  root.append(page);
  return () => page.remove();
}

/**
 * /tester#qa-pass=…: the fragment is already gone from the address bar. Runs BotD, trades the pass for the session
 * token, saves the session like the in-app sign-in does and goes to the return path. On a refusal it says why and
 * links back to qa-init.
 */
export function mountRedeem(cfg, storage, pass) {
  const { root } = getHost();
  const title = h('h2', { id: 'qa-redeem-title' }, 'Signing you in');
  const msg = h('p', { role: 'status', 'aria-live': 'polite' }, 'Checking your sign-in link with qa-init.');
  const body = h('div', { class: 'body' }, title, msg);
  const page = h('div', { class: 'page' },
    h('div', { class: 'surf', role: 'region', 'aria-labelledby': 'qa-redeem-title' }, strip('Tester session', 'Sign in'), body));
  root.append(page);

  let gone = false;
  (async () => {
    const r = await redeemPass(cfg.apiUrl, { pass, campaignId: cfg.campaignId, botd: await botCheck() });
    if (gone) return;
    if (r.ok && r.data?.sessionId && r.data?.token) {
      saveSession(storage, newSession(r.data, { campaignId: cfg.campaignId, apiUrl: cfg.apiUrl }));
      msg.textContent = 'Session started. Taking you to the app.';
      location.assign(safeReturnPath(new URLSearchParams(location.search).get('return'), cfg.returnTo));
      return;
    }
    title.textContent = 'This sign-in did not work';
    msg.remove();
    body.append(h('div', { class: 'alert', role: 'alert' }, messageFor(r.ok ? { status: 500, error: 'no session in response' } : r, 'redeem')));
    const back = qaInitLink(cfg, 'Back to qa-init');
    if (back) body.append(back);
  })();
  return () => { gone = true; page.remove(); };
}

/** Shown on /tester when a session is already running in this tab. */
export function mountActiveNotice(cfg) {
  const { root } = getHost();
  const page = h('div', { class: 'page' },
    h('div', { class: 'surf', role: 'region', 'aria-labelledby': 'qa-active-title' },
      strip('Tester session', 'Running'),
      h('div', { class: 'body' },
        h('h2', { id: 'qa-active-title' }, 'Your tester session is running'),
        h('p', {}, 'Recording pauses on this page. Go back to the app to keep testing, or end the session from the bar at the bottom.'),
        h('a', { class: 'btn', href: cfg.returnTo }, 'Back to the app'))));
  root.append(page);
  return () => page.remove();
}
