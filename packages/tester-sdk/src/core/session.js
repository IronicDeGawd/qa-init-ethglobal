// The active tester session lives in sessionStorage so it survives page navigations in the same tab
// and disappears when the tab closes. Normal visitors never have one, so nothing is recorded for them.

export const SESSION_KEY = 'qa-init:session';
export const MAX_REPORTS = 5;

/**
 * @typedef {{ sessionId: string, token: string, expiresAt: string, campaignId: string,
 *   apiUrl: string, startedAt: number, reportsUsed: number }} StoredSession
 */

/** @returns {StoredSession | null} the session if one is stored, belongs to this campaign and has not expired. */
export function loadSession(storage, { campaignId, apiUrl, now = Date.now() } = {}) {
  let s;
  try { s = JSON.parse(storage.getItem(SESSION_KEY) || 'null'); } catch { s = null; }
  if (!s || typeof s.sessionId !== 'string' || typeof s.token !== 'string') return null;
  if (campaignId && s.campaignId !== campaignId) return null;
  if (apiUrl && s.apiUrl !== apiUrl) return null;
  if (isExpired(s, now)) { clearSession(storage); return null; }
  return s;
}

export function saveSession(storage, s) {
  storage.setItem(SESSION_KEY, JSON.stringify(s));
  return s;
}

/** Builds the stored record from the POST /api/tester-sessions response. */
export function newSession({ sessionId, token, expiresAt }, { campaignId, apiUrl, now = Date.now() }) {
  return { sessionId, token, expiresAt, campaignId, apiUrl, startedAt: now, reportsUsed: 0 };
}

export function clearSession(storage) {
  storage.removeItem(SESSION_KEY);
}

export function isExpired(s, now = Date.now()) {
  const t = Date.parse(s.expiresAt);
  return !Number.isFinite(t) || t <= now;
}

export function reportsLeft(s) {
  return Math.max(0, MAX_REPORTS - (s.reportsUsed || 0));
}

/** Records one more report against the stored session (or marks all used); returns the updated record. */
export function useReport(storage, s, { all = false } = {}) {
  return saveSession(storage, { ...s, reportsUsed: all ? MAX_REPORTS : (s.reportsUsed || 0) + 1 });
}

/** "04:12" or "1:04:12". */
export function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
