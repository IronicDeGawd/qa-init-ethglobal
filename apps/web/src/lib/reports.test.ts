import test from "node:test";
import assert from "node:assert/strict";
import { amountText, decimalsFor, groupReports, plainOutcome, splitBudget, splitDecimals, type ReportLike } from "./reports.ts";

const r = (over: Partial<ReportLike>): ReportLike => ({ id: "r1", title: "t", verdict: "PENDING", ...over });

test("groupReports puts unreviewed inconclusive reports first, as the only ones needing the developer", () => {
  const g = groupReports([
    r({ id: "a", verdict: "REPRODUCED" }),
    r({ id: "b", verdict: "INCONCLUSIVE" }),
    r({ id: "c", verdict: "PENDING" }),
    r({ id: "d", verdict: "INCONCLUSIVE", reviewedBy: "developer" }),
    r({ id: "e", verdict: "DUPLICATE" }),
    r({ id: "f", verdict: "NOT_REPRODUCED" }),
  ]);
  assert.deepEqual(g.needsYou.map((x) => x.id), ["b"]);
  assert.deepEqual(g.inProgress.map((x) => x.id), ["c", "d"]);
  assert.deepEqual(g.settled.map((x) => x.id), ["a", "e", "f"]);
});

test("groupReports handles an empty list", () => {
  assert.deepEqual(groupReports([]), { needsYou: [], inProgress: [], settled: [] });
});

test("plainOutcome says who was paid and how much for a reproduced bug", () => {
  assert.match(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 3 })), /paid 3\.00 USDC from your budget\.$/);
  assert.match(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 2, reviewedBy: "developer" })), /after your review/);
});

test("plainOutcome is honest when a reproduced bug was not paid", () => {
  assert.match(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 0 })), /budget was used up/);
  assert.match(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 3, moneyError: "payout: reverted" })), /did not go through/);
});

test("plainOutcome separates the agent's rejection from the developer's", () => {
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED" })), /app worked/);
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED", reviewedBy: "developer" })), /^You rejected/);
});

test("plainOutcome tells the developer nothing moves while a report is inconclusive", () => {
  assert.match(plainOutcome(r({ verdict: "INCONCLUSIVE" })), /Nobody has been charged or paid/);
  assert.match(plainOutcome(r({ verdict: "DUPLICATE" })), /Nothing was charged/);
  assert.match(plainOutcome(r({ verdict: "PENDING" })), /under a minute/);
});

test("splitBudget splits spent money into tester payouts and agent fees", () => {
  assert.deepEqual(splitBudget(10, 5.8, 4.75), { paidToTesters: 4.75, fees: 1.05, left: 4.2, total: 10 });
  assert.deepEqual(splitBudget(3, 1.75, 1.5), { paidToTesters: 1.5, fees: 0.25, left: 1.25, total: 3 });
});

test("plainOutcome shows a capped payout as the amount really paid and says why it is less", () => {
  const s = plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 0.863636, tableUsdc: 3 }));
  assert.match(s, /paid 0\.863636 USDC from your budget\./);
  assert.match(s, /less than the 3\.00 USDC in your payout table/);
  assert.doesNotMatch(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 3, tableUsdc: 3 })), /less than/);
});

test("amountText keeps two decimals unless more are needed, up to six", () => {
  assert.equal(amountText(3), "3.00");
  assert.equal(amountText(0.05), "0.05");
  assert.equal(amountText(0.136364), "0.136364");
  assert.equal(amountText(0.9999996000000001), "1.00");
  assert.equal(amountText(0.0863636), "0.086364");
  assert.equal(decimalsFor(0.125), 3);
});

test("splitBudget of a capped campaign adds up once printed (testnet c_759676c40bed3f3c)", () => {
  // Budget 1, spent 0.863636 paid + 0.0863636 payout fee + 0.05 report fee, as stored by the API.
  const s = splitBudget(1, 0.9999996000000001, 0.863636);
  assert.deepEqual(s, { paidToTesters: 0.863636, fees: 0.136364, left: 0, total: 1 });
  const d = splitDecimals(s);
  assert.equal(d, 6);
  const sum = Number(amountText(s.paidToTesters, d)) + Number(amountText(s.fees, d)) + Number(amountText(s.left, d));
  assert.equal(amountText(sum, d), amountText(s.total, d));
  assert.equal(splitDecimals(splitBudget(10, 5.8, 4.75)), 2);
});

test("splitBudget never reports more than the budget or negative parts", () => {
  assert.deepEqual(splitBudget(10, 12, 20), { paidToTesters: 10, fees: 0, left: 0, total: 10 });
  assert.deepEqual(splitBudget(10, -1, -1), { paidToTesters: 0, fees: 0, left: 10, total: 10 });
  assert.deepEqual(splitBudget(0, 0, 0), { paidToTesters: 0, fees: 0, left: 0, total: 0 });
});
