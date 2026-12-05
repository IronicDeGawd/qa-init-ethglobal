import test from "node:test";
import assert from "node:assert/strict";
import {
  apiBase,
  appHost,
  listSentence,
  sortCampaigns,
  durationText,
  hashscanTxId,
  isLive,
  pairSteps,
  paidToTesters,
  parseNet,
  reportPaidUsdc,
  reviewErrorText,
  sessionLength,
  sessionOutcome,
  statusSentence,
  stepText,
  timelineText,
  withNet,
  type Campaign,
  type Report,
  type Session,
} from "./developer-api.ts";

const campaign: Campaign = {
  id: "c1",
  appUrl: "https://shop.example",
  status: "FUNDED",
  budgetUsdc: 10,
  spentUsdc: 4.825,
  payouts: { session: 0.25, bug: { low: 1, medium: 2, high: 3 } },
  endsAt: "2026-12-05T15:33:08.000Z",
  chainCampaignId: 17,
};
const NOW_LIVE = Date.parse("2026-12-05T15:00:00Z");
const report = (over: Partial<Report>): Report => ({ id: "r", sessionId: "s", title: "t", expected: "", actual: "", verdict: "PENDING", ...over });
const session = (over: Partial<Session>): Session => ({ id: "s", campaignId: "c1", testerId: "t", startedAt: "2026-12-05T14:33:50.000Z", eventCount: 0, ...over });

test("paidToTesters matches the live testnet run: high bug + reviewed low bug + one session reward", () => {
  const reports = [
    report({ verdict: "REPRODUCED", severity: "high", payoutTx: "x" }),
    report({ verdict: "REPRODUCED", severity: "low", payoutTx: "y", reviewedBy: "developer" }),
    report({ verdict: "NOT_REPRODUCED" }),
    report({ verdict: "REPRODUCED", severity: "medium" }), // no payout went through
  ];
  const sessions = [session({ verdict: "ACCEPTED", payoutTx: "z" }), session({ verdict: "REJECTED" }), session({ verdict: "ACCEPTED" })];
  assert.equal(paidToTesters(campaign, reports, sessions), 4.25);
  assert.equal(reportPaidUsdc(campaign, reports[3]), 0);
});

test("isLive goes by the end time because the API keeps FUNDED until the refund runs", () => {
  assert.equal(isLive(campaign, NOW_LIVE), true);
  assert.equal(isLive(campaign, Date.parse("2026-12-05T16:00:00Z")), false);
  assert.equal(isLive({ ...campaign, status: "ENDED" }, NOW_LIVE), false);
});

test("statusSentence leads with what the developer must do", () => {
  assert.equal(
    statusSentence(campaign, [report({ verdict: "INCONCLUSIVE" }), report({ verdict: "PENDING" }), report({ verdict: "REPRODUCED" })], NOW_LIVE),
    "Your campaign is live. 3 reports so far, 1 needs your decision.",
  );
  assert.equal(statusSentence(campaign, [report({ verdict: "PENDING" })], NOW_LIVE), "Your campaign is live. 1 report so far, 1 being checked by the agent.");
  assert.equal(
    statusSentence(campaign, [report({ verdict: "INCONCLUSIVE", reviewedBy: "developer" })], NOW_LIVE),
    "Your campaign is live. 1 report so far, nothing needs you.",
  );
  assert.match(statusSentence(campaign, [], NOW_LIVE), /No bug reports yet/);
  assert.equal(statusSentence(campaign, [], Date.parse("2026-12-06T00:00:00Z")), "Your campaign has ended. It received no bug reports.");
});

test("durationText and sessionLength read like a person would say them", () => {
  assert.equal(durationText(30_000), "less than a minute");
  assert.equal(durationText(41 * 60_000), "41 min");
  assert.equal(durationText(185 * 60_000), "3 h 5 min");
  assert.equal(durationText(24 * 3600_000), "24 h");
  assert.equal(durationText(3 * 24 * 3600_000), "3 days");
  assert.equal(sessionLength({ startedAt: "2026-12-05T14:33:50.436Z", endedAt: "2026-12-05T14:35:03.084Z" }), "1 min 13 s");
  assert.equal(sessionLength({ startedAt: "2026-12-05T14:33:50Z", endedAt: "2026-12-05T14:34:38Z" }), "48 s");
  assert.equal(sessionLength({ startedAt: "2026-12-05T14:33:50Z" }), null);
});

test("sessionOutcome explains every reward state", () => {
  assert.equal(sessionOutcome(session({ verdict: "ACCEPTED", payoutTx: "x" }), 0.25).label, "Reward paid");
  assert.equal(sessionOutcome(session({ verdict: "REJECTED", reviewReason: "too little activity" }), 0.25).detail, "too little activity");
  assert.equal(sessionOutcome(session({}), 0.25).label, "In progress");
  assert.equal(sessionOutcome(session({ endedAt: "2026-12-05T14:34:00Z", eventCount: 5 }), 0.25).label, "Too short to review");
  assert.equal(sessionOutcome(session({ endedAt: "2026-12-05T14:34:00Z", eventCount: 50 }), 0.25).label, "Being reviewed");
});

test("hashscanTxId converts the SDK form and leaves other ids alone", () => {
  assert.equal(hashscanTxId("0.0.11727648@1796481315.610884196"), "0.0.11727648-1796481315-610884196");
  assert.equal(hashscanTxId("0xabc"), "0xabc");
});

test("tester and agent steps read as plain actions", () => {
  assert.equal(timelineText("navigate /"), "Opened /");
  assert.equal(timelineText('click <button id="add" data-price="4">Add to cart'), 'Clicked "Add to cart"');
  assert.equal(timelineText('type "WELCOME5" into <input id="coupon" placeholder="code"> (inside "Coupon")'), 'Typed "WELCOME5" into "Coupon"');
  assert.equal(timelineText("scroll 400"), "scroll 400");
  assert.equal(stepText({ action: "goto", url: "/" }), "Opened /");
  assert.equal(stepText({ action: "fill", selector: "#coupon", value: "WELCOME5" }), 'Typed "WELCOME5" into #coupon');
});

test("pairSteps lines up both sides and flags agent steps that failed", () => {
  const rows = pairSteps({
    timeline: ["navigate /", 'click <button id="add">Add to cart', 'click <button id="pay">Pay'],
    steps: [{ action: "goto", url: "/" }, { action: "click", selector: "#add" }],
    runLog: ["ok: goto /", "failed: click #add (timeout)"],
  });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { tester: "Opened /", agent: "Opened /", agentOk: true, agentNote: undefined });
  assert.equal(rows[1].agentOk, false);
  assert.equal(rows[1].agentNote, "failed: click #add (timeout)");
  assert.deepEqual(rows[2], { tester: 'Clicked "Pay"', agent: undefined, agentOk: undefined, agentNote: undefined });
  assert.deepEqual(pairSteps(undefined), []);
});

test("sortCampaigns puts running campaigns first, soonest ending first, then the most recently ended", () => {
  const c = (id: string, endsAt: string) => ({ ...campaign, id, endsAt });
  const sorted = sortCampaigns(
    [c("old", "2026-12-04T00:00:00Z"), c("late", "2026-12-07T00:00:00Z"), c("recent", "2026-12-05T10:00:00Z"), c("soon", "2026-12-05T16:00:00Z")],
    NOW_LIVE,
  );
  assert.deepEqual(sorted.map((x) => x.id), ["soon", "late", "recent", "old"]);
});

test("listSentence counts running and ended campaigns and waiting reports", () => {
  const ended = { ...campaign, endsAt: "2026-12-01T00:00:00Z" };
  assert.equal(listSentence([], 0, NOW_LIVE, "mainnet"), "There are no campaigns on mainnet yet.");
  assert.equal(listSentence([campaign, ended, ended], 1, NOW_LIVE, "testnet"), "1 campaign is running on testnet, 2 ended. 1 report is waiting for a developer's decision.");
  assert.equal(listSentence([ended], 0, NOW_LIVE, "testnet"), "No campaign is running on testnet right now; 1 campaign has ended.");
  assert.equal(appHost("https://shop.example.com/"), "shop.example.com");
  assert.equal(appHost("not a url"), "not a url");
});

test("reviewErrorText says what to do for each failure", () => {
  assert.match(reviewErrorText(401, "x"), /developer key/);
  assert.match(reviewErrorText(409, "x"), /already decided/);
  assert.match(reviewErrorText(500, "boom"), /Nothing was paid/);
});

test("parseNet only returns mainnet for the exact value, so a typo never points at real money", () => {
  assert.equal(parseNet("mainnet"), "mainnet");
  assert.equal(parseNet(["mainnet", "testnet"]), "mainnet");
  for (const v of ["testnet", "Mainnet", "", undefined, null, 3]) assert.equal(parseNet(v), "testnet");
});

test("withNet keeps testnet out of the URL and keeps other query values", () => {
  assert.equal(withNet("/campaigns", "testnet"), "/campaigns");
  assert.equal(withNet("/campaigns", "mainnet"), "/campaigns?net=mainnet");
  assert.equal(withNet("/campaigns?net=mainnet&x=1", "testnet"), "/campaigns?x=1");
  assert.equal(withNet("/campaigns?x=1", "mainnet"), "/campaigns?x=1&net=mainnet");
});

test("apiBase falls back to the live hosts without a trailing slash", () => {
  assert.equal(apiBase("testnet"), "https://testnet.35-154-253-246.sslip.io");
  assert.equal(apiBase("mainnet"), "https://api.35-154-253-246.sslip.io");
});
