import { CSS } from './styles.js';

/** Tiny element builder. Strings become text nodes (never HTML), so tester and API text cannot inject markup. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** The mono index line on top of each panel, e.g. "[QA-INIT] → TESTER SESSION". Decorative: hidden from screen readers. */
export function strip(where, end) {
  return h('div', { class: 'strip', 'aria-hidden': 'true' },
    h('span', {}, h('b', {}, '[QA-INIT]'), ` → ${where}`), end ? h('span', { class: 'end' }, end) : null);
}

export const HOST_ID = 'qa-init-root';

/**
 * One host element per page with an open shadow root. `rr-block` keeps the package's own UI out of the
 * recording; the inline !important styles stop host CSS from hiding or moving the host.
 */
export function getHost() {
  let host = document.getElementById(HOST_ID);
  if (host?.shadowRoot) return { host, shadow: host.shadowRoot, root: host.shadowRoot.querySelector('.root') };
  host = document.createElement('div');
  host.id = HOST_ID;
  host.className = 'rr-block';
  host.setAttribute('data-qa-init', '');
  host.style.cssText = 'all:initial !important;position:fixed !important;top:0 !important;left:0 !important;width:0 !important;'
    + 'height:0 !important;z-index:2147483647 !important;display:block !important;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = CSS;
  const root = h('div', { class: 'root' });
  shadow.append(style, root);
  document.body.append(host);
  return { host, shadow, root };
}

export function removeHost() {
  document.getElementById(HOST_ID)?.remove();
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Keeps Tab and Shift+Tab inside `box` (which lives in `shadow`); Escape calls onEscape. Returns a remover. */
export function trapFocus(shadow, box, onEscape) {
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onEscape(); return; }
    if (e.key !== 'Tab') return;
    const items = [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === shadow.activeElement);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1], active = shadow.activeElement;
    if (e.shiftKey && (active === first || !box.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !box.contains(active))) { e.preventDefault(); first.focus(); }
  };
  box.addEventListener('keydown', onKey);
  return () => box.removeEventListener('keydown', onKey);
}
