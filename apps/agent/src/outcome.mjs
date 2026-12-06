// What the worker may record when a job stops part-way. Pure: no database, no chain.
// The rule: once the developer's money has moved for a report (report fee, payout or slash), the report must never
// go back to a state a developer can review, because a review pays or slashes a second time.

export const MONEY_KINDS = ['FEE', 'PAYOUT', 'SLASH'];
const MAX_TEXT = 500;

/** Join money errors into the report's money_error text (null when there are none). */
export function joinErrors(errors, previous = null) {
  const all = [previous, ...errors].filter(Boolean);
  return all.length ? all.join('; ').slice(0, MAX_TEXT) : null;
}

/**
 * Money the escrow moved for one report, from its ledger rows ({ kind, amount_usd, tx_id, note }).
 * LLM and gas rows are the agent's own costs, not the developer's money, so they do not count.
 */
export function moneyFromLedger(rows = []) {
  const moved = rows.filter((r) => MONEY_KINDS.includes(r.kind) && r.tx_id);
  const sum = (pred) => +moved.filter(pred).reduce((n, r) => n + Number(r.amount_usd), 0).toFixed(6);
  return {
    moved,
    paidUsdc: sum((r) => r.kind === 'PAYOUT'),
    feeUsdc: sum((r) => r.kind === 'FEE' && r.note === 'report fee'),
  };
}

/**
 * The flat report fee is charged only when a check really ran. A report on a session with no recorded actions
 * outside the sign-in page gets no model call and no replay, so it is not charged.
 */
export function chargesReportFee(v) {
  return !(v.verdict === 'INCONCLUSIVE' && !(v.evidence?.timeline?.length));
}
export const EMPTY_SESSION_REASON = 'Not verified: the session has no recorded actions outside the sign-in page. No fee charged.';

const listMoved = (moved) => moved.map((r) => `${r.kind} ${r.tx_id}`).join(', ');

/**
 * What runJob writes on a verify_report job that threw while its report was still PENDING.
 * Without money rows nothing was charged or paid. With money rows the report stays out of developer review and
 * goes to an operator.
 * @returns {{ reason: string, moneyError: string|null, paidUsdc: number, feeUsdc: number, moneyMoved: boolean }}
 */
export function failedVerifyOutcome(message, ledgerRows) {
  const msg = String(message || 'unknown error').slice(0, 160);
  const { moved, paidUsdc, feeUsdc } = moneyFromLedger(ledgerRows);
  if (!moved.length) {
    return { reason: `Not verified: the agent could not finish the check (${msg}). No fee charged.`,
      moneyError: null, paidUsdc: 0, feeUsdc: 0, moneyMoved: false };
  }
  return {
    reason: `Not verified: the agent stopped after money moved on-chain (${msg}). An operator must check it; do not pay this report again.`,
    moneyError: `agent stopped after money moved: ${listMoved(moved)}`.slice(0, MAX_TEXT),
    paidUsdc, feeUsdc, moneyMoved: true,
  };
}
