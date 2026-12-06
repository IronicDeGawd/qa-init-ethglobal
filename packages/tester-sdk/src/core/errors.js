// Turns an API failure into one plain sentence a tester can act on.
// `status` 0 means the request never got an answer (offline, DNS, CORS).

/**
 * @param {{ status: number, error?: string, code?: string }} failure
 * @param {'start' | 'redeem' | 'report' | 'end' | 'events'} [action]
 */
export function messageFor({ status, error = '', code }, action = 'start') {
  const e = String(error || '').toLowerCase();
  if (status === 0) return 'Could not reach qa-init. Check your connection and try again.';
  if (code === 'PASS_INVALID') return 'This sign-in link has expired or was already used. Start your session again on qa-init.';
  if (code === 'ORIGIN_MISMATCH') return 'This sign-in link was made for another app. Start your session again on qa-init.';
  if (status === 402) {
    return action === 'report'
      ? 'Your tester bond is empty, so reports are paused. Stake the 0.50 USDC bond again on your tester page.'
      : 'Your 0.50 USDC tester bond is not staked yet. Stake it on your tester page, then start the session again.';
  }
  if (status === 403) {
    if (e.includes('testerkey')) return 'That tester key does not match this tester ID. Use the key you saved when you registered.';
    if (e.includes('blocked')) {
      const why = String(error).split(/blocked:\s*/i)[1];
      return `This tester ID is blocked${why ? ` (${why.trim()})` : ''}. It cannot start sessions or send reports.`;
    }
    if (e.includes('bot check')) return 'The bot check did not pass. Reload the page and try again.';
    if (e.includes('automation')) return 'This browser looks automated, so a session cannot start. Use a normal browser window.';
    return 'qa-init refused this request.';
  }
  if (status === 404) {
    if (e.includes('tester')) return 'No tester has that ID. Copy it again from your tester page.';
    if (e.includes('campaign')) return 'This app has no active test campaign right now, so there is nothing to test.';
    return 'qa-init could not find what this page asked for.';
  }
  if (status === 410) {
    if (e.includes('budget')) return 'This campaign has spent its budget, so no new sessions can start.';
    return 'This test campaign has ended, so no new sessions can start.';
  }
  if (status === 401) return 'Your tester session has ended or expired. Start a new one at /tester.';
  if (status === 429) {
    if (e.includes('reports')) return 'You have used all 5 reports for this session. End it and start a new one to report more.';
    return 'Too many requests in a short time. Wait a minute and try again.';
  }
  if (status === 413) return 'That was too much data to send at once.';
  if (status === 400) {
    if (action === 'report') return 'Fill in what broke and what happened instead.';
    return `qa-init rejected the request: ${error || 'missing details'}.`;
  }
  return `Something went wrong on the qa-init side (error ${status}). Try again in a moment.`;
}
