// Pure request rules for the API: no database, no chain. server.mjs applies them; rules.test.mjs tests them.

/** A refusal is { status, error }; null means go ahead. */
const refuse = (status, error) => ({ status, error });

export const REVIEW_ERRORS = {
  notReviewable: 'only unreviewed INCONCLUSIVE reports can be reviewed',
  notVerified: 'this report was never checked by the agent, so it cannot be paid or rejected',
  campaignInactive: 'this campaign is no longer active on-chain, so its reports cannot be paid or rejected',
  chainUnreadable: 'could not read the campaign on-chain, try again in a minute',
};

/** Never verified: the agent stopped before checking it (its reason says "Not verified:"), or it holds no evidence. */
export const neverVerified = (report) => String(report.reason ?? '').startsWith('Not verified:') || !report.evidence;

/** Can the developer review this report row at all? (Checked before the request body.) */
export function reviewRefusal(report) {
  if (report.verdict !== 'INCONCLUSIVE' || report.reviewed_by === 'developer') return refuse(409, REVIEW_ERRORS.notReviewable);
  if (neverVerified(report)) return refuse(409, REVIEW_ERRORS.notVerified);
  return null;
}

/** onchain: the escrow's view of the campaign, or null when it could not be read. Status 1 = active. */
export function chainRefusal(onchain) {
  if (!onchain) return refuse(503, REVIEW_ERRORS.chainUnreadable);
  if (onchain.status !== 1) return refuse(409, REVIEW_ERRORS.campaignInactive);
  return null;
}
