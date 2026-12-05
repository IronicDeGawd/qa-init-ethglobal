// Records the tester's session with rrweb and posts it in batches. Only ever started while a tester
// session is active. rrweb starts after the page has loaded: running it as an init script hung page
// load in the Phase 0 spike.
import { createBatcher, SENT, RETRY, STOP } from './core/batch.js';
import { sendEvents } from './api.js';

export const FLUSH_MS = 5000;
const KEEPALIVE_LIMIT = 60_000; // browsers cap keepalive bodies at 64 KB in total

// Console and network hooks are installed once per page and forward to whichever recorder is running.
let sink = null;
let hooked = false;

function describe(v) {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function installHooks() {
  if (hooked) return;
  hooked = true;
  const origError = console.error;
  console.error = function (...args) {
    sink?.error(args.map(describe).join(' '));
    return origError.apply(this, args);
  };
  window.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t !== window && (t.src || t.href)) sink?.failed(t.src || t.href, 0); // an image, script or stylesheet failed to load
    else sink?.error(e.message || describe(e.error));
  }, true);
  window.addEventListener('unhandledrejection', (e) => sink?.error(`Unhandled promise rejection: ${describe(e.reason)}`));

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function (input, init) {
      const url = typeof input === 'string' ? input : input?.url ?? String(input);
      try {
        const res = await origFetch.call(this, input, init);
        if (res.status >= 400) sink?.failed(url, res.status);
        return res;
      } catch (err) {
        sink?.failed(url, 0);
        throw err;
      }
    };
  }
  const XHR = window.XMLHttpRequest?.prototype;
  if (XHR) {
    const open = XHR.open, send = XHR.send;
    XHR.open = function (method, url, ...rest) { this.__qaUrl = String(url); return open.call(this, method, url, ...rest); };
    XHR.send = function (...args) {
      this.addEventListener('loadend', () => { if (this.status === 0 || this.status >= 400) sink?.failed(this.__qaUrl, this.status); });
      return send.apply(this, args);
    };
  }
}

const routeOf = () => location.pathname + location.search;

/**
 * @param {{ session: import('./core/session.js').StoredSession, storage: Storage, apiUrl: string, onSessionGone: () => void }} o
 */
export function startRecorder({ session, storage, apiUrl, onSessionGone }) {
  const batcher = createBatcher(storage, session.sessionId);
  let stopRrweb = null, timer = null, stopped = false, route = routeOf();

  const send = async (batch) => {
    const r = await sendEvents(apiUrl, session, batch, false);
    if (r.ok) return SENT;
    if (r.status === 401) return STOP;
    if (r.status === 400 || r.status === 413) return SENT; // the API will never take this batch; drop it
    return RETRY;
  };
  let flushing = null;
  const flush = () => {
    flushing ??= batcher.flush(send).then((r) => {
      flushing = null;
      if (r === STOP && !stopped) { stop(); onSessionGone(); }
      return r;
    });
    return flushing;
  };

  const ownUrl = (url) => String(url).startsWith(apiUrl);
  sink = {
    error: (msg) => batcher.pushConsoleError(msg),
    failed: (url, status) => { if (!ownUrl(url)) batcher.pushFailedRequest({ url, status }); },
  };
  installHooks();

  // On unload: small leftovers go out with keepalive, big ones (a full page snapshot) wait in
  // sessionStorage and are sent first by the next page of this session.
  const onPageHide = () => {
    if (stopped) return;
    const batches = batcher.drain();
    const size = batches.reduce((n, b) => n + JSON.stringify(b).length, 0);
    if (size && size <= KEEPALIVE_LIMIT) for (const b of batches) sendEvents(apiUrl, session, b, true);
    else if (size && !batcher.stash(batches)) for (const b of batches) sendEvents(apiUrl, session, b, false);
  };

  // rrweb is a separate chunk: normal visitors never download it.
  let record = null;
  const begin = async () => {
    if (stopped) return;
    try { ({ record } = await import('rrweb')); } catch (e) { batcher.pushConsoleError(`qa-init: recorder failed to load (${e?.message || e})`); }
    if (stopped) return;
    if (record) stopRrweb = record({ emit: (e) => batcher.push(e), blockClass: 'rr-block', maskInputOptions: { password: true } }) || null;
    timer = setInterval(flush, FLUSH_MS);
  };
  if (document.readyState === 'complete') setTimeout(begin, 0);
  else window.addEventListener('load', begin, { once: true });
  window.addEventListener('pagehide', onPageHide);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    stopRrweb?.();
    window.removeEventListener('load', begin);
    window.removeEventListener('pagehide', onPageHide);
    if (sink && sink.recorder === api) sink = null;
  }

  const api = {
    flush,
    /** Single-page apps change the path without a reload: record it as a navigation the agent can follow. */
    checkRoute() {
      if (stopped || !stopRrweb) return;
      const now = routeOf();
      if (now !== route) { route = now; record.takeFullSnapshot(true); }
    },
    /** Sends what is left, then stops recording. */
    async finish() {
      if (stopped) return;
      stopRrweb?.(); stopRrweb = null;
      clearInterval(timer);
      await flushing;
      await flush();
      stop();
    },
    stop,
    reset: () => batcher.reset(),
  };
  sink.recorder = api;
  return api;
}
