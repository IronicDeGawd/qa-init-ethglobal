// qa-init tester package. One call in your app:  init({ apiUrl, campaignId })
// - on /tester: shows the sign-in for testers;
// - anywhere else: does nothing unless this tab has an active tester session, then records it and shows the pill.
import { SESSION_KEY, loadSession, clearSession, isExpired, useReport } from './core/session.js';
import { messageFor } from './core/errors.js';
import { endSession, sendReport } from './api.js';
import { startRecorder } from './recorder.js';
import { mountSignIn, mountActiveNotice } from './ui/signin.js';
import { mountPill } from './ui/pill.js';
import { removeHost } from './ui/dom.js';

export const DEFAULTS = {
  testerPath: '/tester',
  turnstileSiteKey: '1x00000000000000000000AA', // Cloudflare's always-pass test key; set your own for production
  returnTo: '/',
  testerHomeUrl: undefined,
};

let current = null;

/**
 * @param {{ apiUrl: string, campaignId: string, turnstileSiteKey?: string, testerPath?: string,
 *   testerHomeUrl?: string, returnTo?: string }} options
 */
export function init(options) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return { destroy() {}, get active() { return false; } };
  if (current) return current;
  if (!options?.apiUrl || !options?.campaignId) throw new TypeError('qa-init: init({ apiUrl, campaignId }) needs both values');

  const cfg = { ...DEFAULTS, ...options, apiUrl: String(options.apiUrl).replace(/\/+$/, '') };
  for (const k of Object.keys(cfg)) if (cfg[k] === undefined) cfg[k] = DEFAULTS[k];
  let storage;
  try { storage = window.sessionStorage; storage.getItem('qa-init:probe'); } catch { return { destroy() {}, get active() { return false; } }; }

  const testerPathRe = new RegExp(`^${cfg.testerPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/+$/, '')}(/|$)`);
  const onTesterPage = () => testerPathRe.test(location.pathname);
  const getSession = () => loadSession(storage, { campaignId: cfg.campaignId, apiUrl: cfg.apiUrl });

  let recorder = null, pill = null, unmountPage = null, pageKind = null, timer = null, over = false;

  function sessionOver(text) {
    over = true;
    recorder?.stop(); recorder?.reset(); recorder = null;
    clearSession(storage);
    if (pill) pill.message(text); else removeHost();
  }

  async function end() {
    const s = getSession();
    if (recorder) await recorder.finish();
    if (s) await endSession(cfg.apiUrl, s); // 401 here just means it already ended
    recorder?.reset(); recorder = null;
    sessionOver('Session ended. Thanks: the agent now reviews your recording.');
  }

  async function report(r) {
    let s = getSession();
    if (!s) return { ok: false, message: messageFor({ status: 401 }, 'report') };
    if (recorder) await recorder.flush(); // the agent needs the steps up to now before it replays them
    const res = await sendReport(cfg.apiUrl, s, r);
    if (res.ok) { useReport(storage, s); return { ok: true }; }
    if (res.status === 429 && /reports/i.test(res.error || '')) useReport(storage, s, { all: true });
    if (res.status === 401) setTimeout(() => sessionOver(messageFor({ status: 401 }, 'report')), 0);
    return { ok: false, message: messageFor(res, 'report') };
  }

  function sync() {
    const s = over ? null : getSession();
    const tester = onTesterPage();
    const want = tester ? (s ? 'active' : 'signin') : null;
    if (want !== pageKind) {
      unmountPage?.(); unmountPage = null; pageKind = want;
      if (want === 'signin') unmountPage = mountSignIn(cfg, storage);
      if (want === 'active') unmountPage = mountActiveNotice(cfg);
    }
    if (!s) {
      if (!over && (recorder || pill)) sessionOver('Your tester session has ended.');
      return;
    }
    if (!pill) pill = mountPill({ getSession, onEnd: end, onReport: report });
    pill.tick();
    if (tester && recorder) { recorder.finish(); recorder = null; }
    if (!tester && !recorder) recorder = startRecorder({ session: s, storage, apiUrl: cfg.apiUrl, onSessionGone: () => sessionOver(messageFor({ status: 401 })) });
    recorder?.checkRoute();
  }

  // Expiry is checked before loadSession forgets the record, so the tester gets the right sentence.
  const tick = () => {
    const raw = storage.getItem(SESSION_KEY);
    if ((recorder || pill) && raw) {
      try { if (isExpired(JSON.parse(raw))) { sessionOver('Your session expired. Start a new one at /tester.'); return; } } catch { /* fall through */ }
    }
    sync();
  };

  const start = () => { sync(); timer = setInterval(tick, 1000); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });

  current = {
    get active() { return Boolean(getSession()); },
    destroy() {
      clearInterval(timer);
      document.removeEventListener('DOMContentLoaded', start);
      recorder?.stop(); recorder = null;
      unmountPage?.(); pill?.remove();
      removeHost();
      current = null;
    },
  };
  return current;
}

/** The active session in this tab, if any (sessionId, expiresAt, reportsUsed). The token is not exposed. */
export function getSession(campaignId) {
  if (typeof window === 'undefined') return null;
  try {
    const s = loadSession(window.sessionStorage, { campaignId });
    return s && { sessionId: s.sessionId, campaignId: s.campaignId, expiresAt: s.expiresAt, startedAt: s.startedAt, reportsUsed: s.reportsUsed };
  } catch { return null; }
}
