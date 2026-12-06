// Response shapes: database rows -> API JSON. Pure: server.mjs uses them, out.test.mjs tests them.

export const campaignOut = (r) => r && ({
  id: r.id, appUrl: r.app_url, status: r.status, budgetUsdc: Number(r.budget_usdc), spentUsdc: Number(r.spent_usdc),
  payouts: r.payouts, endsAt: r.ends_at, chainCampaignId: r.chain_campaign_id, rail: r.rail ?? 'hedera',
});

/** tachiBonded: live hasBond on the Tachi escrow, null when the rail is off, no address is set, or the read failed. */
export const testerOut = (t, tachiBonded = null) => ({
  id: t.id, hederaAccountId: t.hedera_account_id, github: t.github, bondUsdc: Number(t.bond_usdc),
  earnedUsdc: Number(t.earned_usdc), ensName: t.ens_name ?? undefined, tachiAddress: t.tachi_address ?? null, tachiBonded,
});

// NUMERIC comes back from pg as a string; null stays null (report still pending, or older than the column).
const money = (v) => (v === null || v === undefined ? null : Number(v));

export const reportOut = (r) => ({
  id: r.id, sessionId: r.session_id, title: r.title, expected: r.expected, actual: r.actual, verdict: r.verdict,
  severity: r.severity ?? undefined, reason: r.reason ?? undefined, evidence: r.evidence ?? undefined,
  payoutTx: r.payout_tx ?? undefined, hcsSeq: r.hcs_seq ?? undefined, duplicateOf: r.duplicate_of ?? undefined,
  reviewedBy: r.reviewed_by ?? undefined, moneyError: r.money_error ?? undefined, screenshotUrl: r.screenshot ? `/api/reports/${r.id}/screenshot` : undefined,
  paidUsdc: money(r.paid_usdc), feeChargedUsdc: money(r.fee_usdc), rail: r.rail ?? 'hedera',
});

/** A tester's report: the campaign report shape plus which campaign it belongs to and that campaign's app URL. */
export const testerReportOut = (r) => ({ ...reportOut(r), campaignId: r.campaign_id, appUrl: r.campaign_app_url });

export const TESTER_REPORTS_LIMIT = 100;

/**
 * GET /api/campaigns: every campaign, or only those funded by one developer account (exact match) and/or on one
 * rail when given. The rail is checked by the route first (rules.mjs railFilterError).
 */
export function campaignListQuery(developer, rail) {
  const where = []; const params = [];
  if (typeof developer === 'string' && developer !== '') { params.push(developer); where.push(`developer_account=$${params.length}`); }
  if (typeof rail === 'string' && rail !== '') { params.push(rail); where.push(`rail=$${params.length}`); }
  return { text: `SELECT * FROM campaigns ${where.length ? `WHERE ${where.join(' AND ')} ` : ''}ORDER BY created_at DESC`, params };
}
