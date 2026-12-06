import test from "node:test";
import assert from "node:assert/strict";
import { newestFirst, testerPaidUsdc, testerReading, type TesterReport } from "./tester-reports.ts";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const r = (over: Partial<TesterReport>): TesterReport => ({
  id: "r",
  sessionId: "s",
  campaignId: "c",
  appUrl: "https://shop.example",
  title: "t",
  expected: "",
  actual: "",
  verdict: "PENDING",
  ...over,
});

test("testerPaidUsdc: the API amount, else the capped note, else unknown for a paid report", () => {
  assert.equal(testerPaidUsdc(r({ verdict: "REPRODUCED", paidUsdc: 3 })), 3);
  assert.equal(testerPaidUsdc(r({ verdict: "REPRODUCED", payoutTx: "x", reason: "ok (budget low: paid 0.863636 of 3 USDC)" })), 0.863636);
  assert.equal(testerPaidUsdc(r({ verdict: "REPRODUCED", payoutTx: "x" })), null);
  assert.equal(testerPaidUsdc(r({ verdict: "REPRODUCED" })), 0);
  assert.equal(testerPaidUsdc(r({ verdict: "DUPLICATE" })), 0);
});

test("testerReading says what happened to the tester's money", () => {
  assert.equal(testerReading(r({ verdict: "REPRODUCED", paidUsdc: 3 }), NOW).outcome, "The agent saw the bug too. You were paid 3.00 USDC.");
  assert.match(testerReading(r({ verdict: "REPRODUCED", payoutTx: "x", reason: "(budget low: paid 0.5 of 3 USDC)" }), NOW).outcome, /paid 0\.50 USDC\. That is less/);
  assert.match(testerReading(r({ verdict: "REPRODUCED", paidUsdc: 0 }), NOW).outcome, /budget was used up, so you were not paid/);
  assert.match(testerReading(r({ verdict: "REPRODUCED", moneyError: "payout: reverted" }), NOW).outcome, /did not go through/);
  assert.match(testerReading(r({ verdict: "REPRODUCED", payoutTx: "x" }), NOW).outcome, /You were paid for it/);
  assert.match(testerReading(r({ verdict: "REPRODUCED", paidUsdc: 1, reviewedBy: "developer" }), NOW).outcome, /^The developer confirmed/);
  assert.equal(testerReading(r({ verdict: "NOT_REPRODUCED" }), NOW).outcome, "The agent repeated your steps and the app worked. 0.10 USDC of your bond was kept.");
  assert.match(testerReading(r({ verdict: "NOT_REPRODUCED", reason: "(nothing to slash, tester blocked)" }), NOW).outcome, /already been withdrawn/);
  assert.match(testerReading(r({ verdict: "NOT_REPRODUCED", moneyError: "slash: x" }), NOW).outcome, /nothing was taken/);
  assert.match(testerReading(r({ verdict: "INCONCLUSIVE", reason: "Not verified: campaign has ended on-chain. No fee charged." }), NOW).outcome, /^Not checked: the campaign had already ended/);
  assert.equal(testerReading(r({ verdict: "INCONCLUSIVE", evidence: {} }), NOW).label, "Developer decides");
  assert.equal(testerReading(r({ verdict: "DUPLICATE" }), NOW).label, "Duplicate");
});

test("testerReading: a pending report older than 15 minutes did not finish", () => {
  assert.equal(testerReading(r({ createdAt: "2026-12-06T11:59:00Z" }), NOW).label, "Being checked");
  assert.equal(testerReading(r({ createdAt: "2026-12-06T11:00:00Z" }), NOW).label, "Not finished");
  assert.equal(testerReading(r({}), NOW).label, "Being checked");
});

test("newestFirst sorts by createdAt and keeps API order otherwise", () => {
  const a = r({ id: "a", createdAt: "2026-12-01T00:00:00Z" });
  const b = r({ id: "b", createdAt: "2026-12-03T00:00:00Z" });
  const c = r({ id: "c" });
  assert.deepEqual(newestFirst([a, b]).map((x) => x.id), ["b", "a"]);
  assert.deepEqual(newestFirst([c, a]).map((x) => x.id), ["c", "a"]);
});
