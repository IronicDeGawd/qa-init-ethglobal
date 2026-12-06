// Response shapes: database rows -> API JSON. Pure: server.mjs uses them, out.test.mjs tests them.

export const campaignOut = (r) => r && ({
  id: r.id, appUrl: r.app_url, status: r.status, budgetUsdc: Number(r.budget_usdc), spentUsdc: Number(r.spent_usdc),
  payouts: r.payouts, endsAt: r.ends_at, chainCampaignId: r.chain_campaign_id,
});

// NUMERIC comes back from pg as a string; null stays null (report still pending, or older than the column).
const money = (v) => (v === null || v === undefined ? null : Number(v));

export const reportOut = (r) => ({
  id: r.id, sessionId: r.session_id, title: r.title, expected: r.expected, actual: r.actual, verdict: r.verdict,
  severity: r.severity ?? undefined, reason: r.reason ?? undefined, evidence: r.evidence ?? undefined,
  payoutTx: r.payout_tx ?? undefined, hcsSeq: r.hcs_seq ?? undefined, duplicateOf: r.duplicate_of ?? undefined,
  reviewedBy: r.reviewed_by ?? undefined, moneyError: r.money_error ?? undefined, screenshotUrl: r.screenshot ? `/api/reports/${r.id}/screenshot` : undefined,
  paidUsdc: money(r.paid_usdc), feeChargedUsdc: money(r.fee_usdc),
});

/** A tester's report: the campaign report shape plus which campaign it belongs to and that campaign's app URL. */
export const testerReportOut = (r) => ({ ...reportOut(r), campaignId: r.campaign_id, appUrl: r.campaign_app_url });

export const TESTER_REPORTS_LIMIT = 100;

/** GET /api/campaigns: every campaign, or only those funded by one Hedera account (exact match) when given. */
export function campaignListQuery(developer) {
  if (typeof developer !== 'string' || developer === '') return { text: 'SELECT * FROM campaigns ORDER BY created_at DESC', params: [] };
  return { text: 'SELECT * FROM campaigns WHERE developer_account=$1 ORDER BY created_at DESC', params: [developer] };
}
