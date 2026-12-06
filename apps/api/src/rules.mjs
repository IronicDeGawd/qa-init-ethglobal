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

// ---------------------------------------------------------------- tester input bounds
// Tester text goes into paid model prompts, so it is bounded here. The tester package already caps error lists the
// same way; a direct API caller must not get around that.
export const LIMITS = { title: 200, text: 2000, listItems: 50, itemChars: 500 };
const MAX_INT = 2_147_483_647; // Postgres INT

const isText = (v) => typeof v === 'string';

/** POST /api/reports body: plain-words error, or null when it is acceptable. */
export function reportInputError(b) {
  if (!b.title || !b.actual) return 'title and actual required';
  if (!isText(b.title) || !isText(b.actual) || (b.expected != null && !isText(b.expected))) return 'title, expected and actual must be text';
  if (b.title.length > LIMITS.title) return `title is too long: at most ${LIMITS.title} characters`;
  if ((b.expected ?? '').length > LIMITS.text) return `expected is too long: at most ${LIMITS.text} characters`;
  if (b.actual.length > LIMITS.text) return `actual is too long: at most ${LIMITS.text} characters`;
  if (b.atTimestamp != null && !(Number.isSafeInteger(b.atTimestamp) && b.atTimestamp >= 0)) return 'atTimestamp must be a whole number of milliseconds since 1970';
  return null;
}

/** POST /api/tester-sessions/:id/events body. */
export function eventBatchError(b) {
  if (!Array.isArray(b.events) || !Number.isInteger(b.seq) || b.seq < 0 || b.seq > MAX_INT) return 'seq (a whole number from 0) and events (an array) required';
  return null;
}

/** At most 50 items; strings and URLs cut to 500 characters. Failed requests keep their { url, status } shape. */
export function capList(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, LIMITS.listItems).map((x) => {
    if (x && typeof x === 'object' && !Array.isArray(x)) return { url: String(x.url ?? '').slice(0, LIMITS.itemChars), status: Number(x.status) || 0 };
    return String(x).slice(0, LIMITS.itemChars);
  });
}

/** A JSON body must be an object; anything else (array, number, null) is a 400. */
export const isJsonObject = (b) => b !== null && typeof b === 'object' && !Array.isArray(b);

/** onchain: the escrow's view of the campaign, or null when it could not be read. Status 1 = active. */
export function chainRefusal(onchain) {
  if (!onchain) return refuse(503, REVIEW_ERRORS.chainUnreadable);
  if (onchain.status !== 1) return refuse(409, REVIEW_ERRORS.campaignInactive);
  return null;
}
