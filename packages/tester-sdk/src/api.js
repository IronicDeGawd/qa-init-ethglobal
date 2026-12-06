// Calls to the qa-init API. Uses the browser's own fetch captured before the recorder wraps it,
// so the package's traffic never shows up as the app's failed requests.

const nativeFetch = typeof fetch === 'function' ? fetch.bind(globalThis) : null;

/** @returns {Promise<{ ok: boolean, status: number, data?: any, error?: string }>} */
export async function call(apiUrl, path, { body, token, keepalive = false } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await nativeFetch(apiUrl + path, {
      method: 'POST', headers, body: body === undefined ? undefined : JSON.stringify(body), keepalive, credentials: 'omit',
    });
  } catch {
    return { ok: false, status: 0 };
  }
  let data;
  if (res.status !== 204) { try { data = await res.json(); } catch { data = undefined; } }
  return res.ok ? { ok: true, status: res.status, data } : { ok: false, status: res.status, error: data?.error, code: data?.code };
}

export const startSession = (apiUrl, body) => call(apiUrl, '/api/tester-sessions', { body });
export const redeemPass = (apiUrl, body) => call(apiUrl, '/api/tester-sessions/redeem', { body });
export const sendEvents = (apiUrl, s, batch, keepalive) =>
  call(apiUrl, `/api/tester-sessions/${encodeURIComponent(s.sessionId)}/events`, { body: batch, token: s.token, keepalive });
export const endSession = (apiUrl, s) =>
  call(apiUrl, `/api/tester-sessions/${encodeURIComponent(s.sessionId)}/end`, { token: s.token });
export const sendReport = (apiUrl, s, report) =>
  call(apiUrl, '/api/reports', { body: { sessionId: s.sessionId, ...report }, token: s.token });
