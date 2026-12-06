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

// ---------------------------------------------------------------- settlement rails
export const RAIL_IDS = ['hedera', 'tachi'];
export const TACHI_OFF = 'the Tachi rail is not enabled on this server';
export const isEvmAddress = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);

/** ?rail= on GET /api/campaigns: absent, or one of the rail ids. */
export const railFilterError = (rail) => (rail === undefined || rail === '' || RAIL_IDS.includes(rail) ? null : `rail must be one of ${RAIL_IDS.join(', ')}`);

/**
 * POST /api/campaigns rail checks (after the shape checks): { rail, developer } to go ahead, or a refusal.
 * On Tachi the developer is the EVM address that funded TachiCampaignEscrow, stored lower-case.
 */
export function campaignRail(b, tachiOn) {
  const rail = b.rail ?? 'hedera';
  if (!RAIL_IDS.includes(rail)) return refuse(400, `rail must be one of ${RAIL_IDS.join(', ')}`);
  if (rail === 'hedera') return { rail, developer: b.developerAccountId };
  if (!tachiOn) return refuse(400, TACHI_OFF);
  if (!isEvmAddress(b.developerAccountId)) return refuse(400, 'on the tachi rail developerAccountId is the developer EVM address (0x + 40 hex)');
  return { rail, developer: b.developerAccountId.toLowerCase() };
}

/** PUT /api/testers/:id/tachi-address body: plain-words error, or null. */
export function tachiAddressError(b) {
  if (!isEvmAddress(b.tachiAddress)) return 'tachiAddress must be an EVM address: 0x + 40 hex characters';
  return null;
}

/**
 * Starting a session on a tachi campaign. bonded: live hasBond (false when the read failed), or null when chain
 * checks are skipped. A refusal carries a code the web app acts on.
 */
export function tachiSessionRefusal({ tachiOn, tachiAddress, bonded }) {
  if (!tachiOn) return refuse(503, TACHI_OFF);
  if (!tachiAddress) return { status: 409, code: 'TACHI_ADDRESS_REQUIRED', error: 'this campaign pays on Tachi: set your Tachi address first (PUT /api/testers/:id/tachi-address)' };
  if (bonded === false) return { status: 409, code: 'TACHI_BOND_REQUIRED', error: 'stake the 0.50 tUSDC tester bond in the Tachi escrow before testing (qa-init-tachi stake)' };
  return null;
}

// ---------------------------------------------------------------- session handoff pass
// qa-init's own site starts the session (Turnstile runs there) and gets a one-time pass; the tester package on the
// app redeems it for the session token. See POST /api/tester-sessions { handoff: true } and .../redeem.
export const PASS_TTL_MS = 120_000;
export const PASS_INVALID = { status: 410, code: 'PASS_INVALID', error: 'this sign-in pass is wrong, expired or already used: start the session again on qa-init' };
export const ORIGIN_MISMATCH = { status: 403, code: 'ORIGIN_MISMATCH', error: 'this sign-in pass belongs to another app' };

/**
 * Can this pass be redeemed? session: the row found by pass hash (null when none), with campaign_id, ended_at,
 * expires_at and pass_expires_at. Wrong campaign is treated like a wrong pass.
 */
export function passRefusal(session, { campaignId, now = Date.now() }) {
  if (!session || session.ended_at || session.campaign_id !== campaignId) return PASS_INVALID;
  const passEnds = Date.parse(session.pass_expires_at), sessionEnds = Date.parse(session.expires_at);
  if (!(passEnds > now) || !(sessionEnds > now)) return PASS_INVALID;
  return null;
}

/** No Origin header: allowed. Otherwise its host (with port) must equal the host of the campaign's appUrl. */
export function originMatches(origin, appUrl) {
  if (origin == null || origin === '') return true;
  try { return new URL(origin).host === new URL(appUrl).host; } catch { return false; }
}

/** onchain: the escrow's view of the campaign, or null when it could not be read. Status 1 = active. */
export function chainRefusal(onchain) {
  if (!onchain) return refuse(503, REVIEW_ERRORS.chainUnreadable);
  if (onchain.status !== 1) return refuse(409, REVIEW_ERRORS.campaignInactive);
  return null;
}
