// The one-time sign-in pass qa-init's site puts in the tester page's fragment: <app>/tester#qa-pass=<pass>.
// A fragment is never sent to the app's server; the package removes it from the address bar before redeeming it.

export const PASS_PARAM = 'qa-pass';

/**
 * @param {string} hash location.hash, with or without the leading "#"
 * @returns {{ pass: string | null, hash: string }} the pass (null when absent or empty) and the fragment left
 *   once it is removed ("" when nothing else was in it, otherwise "#rest").
 */
export function readPass(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw) return { pass: null, hash: '' };
  const params = new URLSearchParams(raw);
  if (!params.has(PASS_PARAM)) return { pass: null, hash: `#${raw}` };
  const pass = (params.get(PASS_PARAM) || '').trim();
  params.delete(PASS_PARAM);
  const rest = params.toString();
  return { pass: pass || null, hash: rest ? `#${rest}` : '' };
}
