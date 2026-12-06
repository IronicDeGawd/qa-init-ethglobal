// The floating pill shown while a tester session is active, and the report dialog it opens.
import { h, getHost, trapFocus, strip } from './dom.js';
import { formatElapsed, reportsLeft, MAX_REPORTS } from '../core/session.js';

/**
 * @param {{ getSession: () => any, onEnd: () => Promise<void>, onReport: (r: object) => Promise<{ ok: boolean, message?: string }> }} o
 */
export function mountPill({ getSession, onEnd, onReport }) {
  const { shadow, root } = getHost();
  const pill = h('div', { class: 'pill', role: 'region', 'aria-label': 'qa-init tester session' });
  root.append(pill);
  let time = null, reportBtn = null, closeDialog = null;

  function recording() {
    time = h('span', { class: 'time mono' });
    reportBtn = h('button', { class: 'btn', type: 'button', onclick: openDialog }, 'Report bug');
    pill.replaceChildren(
      h('span', { class: 'state' }, h('span', { class: 'dot live', 'aria-hidden': 'true' }), 'Recording', time),
      reportBtn,
      h('button', { class: 'btn q', type: 'button', onclick: confirmEnd }, 'End session'));
    tick();
  }

  function confirmEnd() {
    const keep = h('button', { class: 'btn q', type: 'button', onclick: () => { recording(); reportBtn.focus(); } }, 'Keep recording');
    const end = h('button', { class: 'btn', type: 'button', onclick: async () => {
      pill.replaceChildren(h('span', { class: 'state', role: 'status' }, 'Ending session'));
      await onEnd();
    } }, 'End session');
    pill.replaceChildren(h('span', { class: 'state ask' }, 'End this session?'), end, keep);
    keep.focus();
  }

  function tick() {
    const s = getSession();
    if (time && s) time.textContent = formatElapsed(Date.now() - s.startedAt);
  }

  /** Replaces the pill's content with a sentence and a Close button (session over). */
  function message(text) {
    closeDialog?.();
    const close = h('button', { class: 'btn q', type: 'button', onclick: () => pill.remove() }, 'Close');
    pill.replaceChildren(h('span', { class: 'msg', role: 'status' }, text), close);
    time = null;
    close.focus({ preventScroll: true });
  }

  function openDialog() {
    if (closeDialog) return;
    const s = getSession();
    if (!s) return;
    const openedAt = Date.now(); // the moment the tester saw the bug, sent as atTimestamp
    const left = reportsLeft(s);
    const err = h('div', { class: 'alert', role: 'alert' });
    const title = h('input', { id: 'qa-r-title', required: true, maxlength: '200' });
    const expected = h('textarea', { id: 'qa-r-expected', rows: '2', maxlength: '2000' });
    const actual = h('textarea', { id: 'qa-r-actual', rows: '2', required: true, maxlength: '2000' });
    const send = h('button', { class: 'btn grow', type: 'submit', disabled: left === 0 }, 'Send to the agent');
    const cancel = h('button', { class: 'btn q', type: 'button', onclick: () => close() }, 'Cancel');
    const hint = left === 0
      ? h('p', { class: 'hint warn' }, `You have used all ${MAX_REPORTS} reports for this session. End it and start a new one to report more.`)
      : h('p', { class: 'hint' }, 'The agent repeats your recorded steps in its own browser. ',
        h('span', { class: 'warn' }, 'If it cannot see the bug, 0.10 USDC is taken from your bond (slashed). '),
        h('strong', {}, `${left} of ${MAX_REPORTS} reports left`), ' in this session.');

    const form = h('form', { class: 'surf', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'qa-r-head', novalidate: true },
      strip('Report bug', `${left}/${MAX_REPORTS} left`),
      h('div', { class: 'body' },
        h('h2', { id: 'qa-r-head' }, 'Report a bug'),
        h('label', { for: 'qa-r-title' }, 'What broke, in one line', title),
        h('label', { for: 'qa-r-expected' }, 'What you expected', expected),
        h('label', { for: 'qa-r-actual' }, 'What happened instead', actual),
        h('div', { class: 'note' }, hint), err,
        h('div', { class: 'row' }, send, cancel)));
    const scrim = h('div', { class: 'scrim', onclick: (e) => { if (e.target === scrim) close(); } }, form);
    root.append(scrim);
    const untrap = trapFocus(shadow, form, () => close());
    // If focus somehow lands in the page behind the dialog, bring it back.
    const guard = () => { if (closeDialog && document.activeElement !== shadow.host) (left ? title : cancel).focus(); };
    document.addEventListener('focusin', guard);
    (left ? title : cancel).focus();

    function close() {
      untrap(); document.removeEventListener('focusin', guard);
      scrim.remove(); closeDialog = null;
      reportBtn?.isConnected && reportBtn.focus();
    }
    closeDialog = close;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (!title.value.trim() || !actual.value.trim()) {
        err.textContent = 'Fill in what broke and what happened instead.';
        (title.value.trim() ? actual : title).focus();
        return;
      }
      send.disabled = true; cancel.disabled = true; send.textContent = 'Sending';
      const r = await onReport({ title: title.value.trim(), expected: expected.value.trim(), actual: actual.value.trim(), atTimestamp: openedAt });
      if (!closeDialog) return; // session ended meanwhile
      if (!r.ok) {
        err.textContent = r.message; send.disabled = reportsLeft(getSession() || s) === 0; cancel.disabled = false; send.textContent = 'Send to the agent';
        return;
      }
      const done = h('button', { class: 'btn', type: 'button', onclick: () => close() }, 'Close');
      const nowLeft = reportsLeft(getSession() || s);
      form.replaceChildren(
        strip('Report sent', `${nowLeft}/${MAX_REPORTS} left`),
        h('div', { class: 'body' },
          h('h2', { id: 'qa-r-head' }, 'Report sent'),
          h('p', { class: 'good', role: 'status' }, 'The agent is repeating your recorded steps now.'),
          h('p', {}, `If it sees the bug, you are paid from the campaign; if it cannot, 0.10 USDC of your bond is slashed. The result shows on your tester page. ${nowLeft} of ${MAX_REPORTS} reports left.`),
          h('div', { class: 'row' }, done)));
      done.focus();
    });
  }

  recording();
  return { tick, message, remove: () => { closeDialog?.(); pill.remove(); } };
}
