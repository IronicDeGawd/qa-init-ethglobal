// Collects rrweb events, console errors and failed requests, and turns them into numbered batches for
// POST /api/tester-sessions/:id/events. The API ignores a repeated seq (ON CONFLICT DO NOTHING), so the
// counter is kept in sessionStorage and keeps counting across page loads of the same session.

export const SEQ_KEY = 'qa-init:seq';
export const STASH_KEY = 'qa-init:pending';
const MAX_TEXT = 500;

/** Send result: 'ok' (stored), 'retry' (keep the batch and try again later), 'stop' (session is over). */
export const SENT = 'ok', RETRY = 'retry', STOP = 'stop';

export function createBatcher(storage, sessionId, { maxErrors = 50, maxRequests = 50, maxQueue = 20 } = {}) {
  let events = [], consoleErrors = [], failedRequests = [];
  let queue = [];

  const read = (key) => { try { return JSON.parse(storage.getItem(key) || 'null'); } catch { return null; } };
  const write = (key, v) => { try { storage.setItem(key, JSON.stringify(v)); return true; } catch { return false; } };

  function nextSeq() {
    const s = read(SEQ_KEY);
    const seq = s && s.sessionId === sessionId && Number.isInteger(s.next) ? s.next : 0;
    write(SEQ_KEY, { sessionId, next: seq + 1 });
    return seq;
  }

  /** Brings back batches a previous page stashed when it unloaded. */
  function restore() {
    const st = read(STASH_KEY);
    if (!st) return;
    storage.removeItem(STASH_KEY);
    if (st.sessionId === sessionId && Array.isArray(st.batches)) queue = [...st.batches, ...queue];
  }

  return {
    push(e) { events.push(e); },
    pushConsoleError(msg) {
      if (consoleErrors.length < maxErrors) consoleErrors.push(String(msg).slice(0, MAX_TEXT));
    },
    pushFailedRequest({ url, status }) {
      if (failedRequests.length < maxRequests) failedRequests.push({ url: String(url).slice(0, MAX_TEXT), status: Number(status) || 0 });
    },
    hasPending() { return events.length + consoleErrors.length + failedRequests.length > 0 || queue.length > 0; },
    get queued() { return queue.length; },

    /** Moves whatever was collected into a numbered batch; null when there is nothing new. */
    take() {
      if (!events.length && !consoleErrors.length && !failedRequests.length) return null;
      const batch = { seq: nextSeq(), events, consoleErrors, failedRequests };
      events = []; consoleErrors = []; failedRequests = [];
      return batch;
    },

    /** Sends every waiting batch in order. Stops at the first one that must be retried. */
    async flush(send) {
      restore();
      const b = this.take();
      if (b) queue.push(b);
      if (queue.length > maxQueue) queue = queue.slice(-maxQueue);
      while (queue.length) {
        const r = await send(queue[0]);
        if (r === RETRY) return RETRY;
        if (r === STOP) { queue = []; return STOP; }
        queue.shift();
      }
      return SENT;
    },

    /** On page unload: hands back everything not yet sent, so the caller can beacon it or stash it. */
    drain() {
      restore();
      const b = this.take();
      if (b) queue.push(b);
      const out = queue; queue = [];
      return out;
    },

    /** Keeps unsent batches for the next page load of this session. Returns false if storage is full. */
    stash(batches) {
      if (!batches.length) return true;
      const prev = read(STASH_KEY);
      const kept = prev && prev.sessionId === sessionId && Array.isArray(prev.batches) ? prev.batches : [];
      return write(STASH_KEY, { sessionId, batches: [...kept, ...batches] });
    },

    /** Forgets the counter and anything stashed once the session is over. */
    reset() {
      events = []; consoleErrors = []; failedRequests = []; queue = [];
      storage.removeItem(SEQ_KEY); storage.removeItem(STASH_KEY);
    },
  };
}
