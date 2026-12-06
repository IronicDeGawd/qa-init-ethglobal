import test from "node:test";
import assert from "node:assert/strict";
import {
  amountText,
  bondTaken,
  decimalsFor,
  moneySummary,
  moneyFailed,
  groupReports,
  notCheckedReason,
  plainOutcome,
  reportLabel,
  splitBudget,
  splitDecimals,
  type ReportLike,
} from "./reports.ts";

const r = (over: Partial<ReportLike>): ReportLike => ({ id: "r1", title: "t", verdict: "PENDING", ...over });

test("groupReports puts unreviewed inconclusive reports first, as the only ones needing the developer", () => {
  const g = groupReports([
    r({ id: "a", verdict: "REPRODUCED" }),
    r({ id: "b", verdict: "INCONCLUSIVE", evidence: { runLog: ["ok: goto /"] } }),
    r({ id: "c", verdict: "PENDING" }),
    r({ id: "d", verdict: "INCONCLUSIVE", reviewedBy: "developer" }),
    r({ id: "e", verdict: "DUPLICATE" }),
    r({ id: "f", verdict: "NOT_REPRODUCED" }),
  ]);
  assert.deepEqual(g.needsYou.map((x) => x.id), ["b"]);
  assert.deepEqual(g.inProgress.map((x) => x.id), ["c", "d"]);
  assert.deepEqual(g.settled.map((x) => x.id), ["a", "e", "f"]);
});

test("groupReports keeps never-checked reports and ended campaigns out of Needs you", () => {
  const checked = { evidence: { runLog: ["ok"] } };
  const reports = [
    r({ id: "budget", verdict: "INCONCLUSIVE", reviewedBy: "agent", reason: "Not verified: campaign budget is used up. No fee charged." }),
    r({ id: "ended", verdict: "INCONCLUSIVE", reviewedBy: "agent", reason: "Not verified: campaign has ended on-chain. No fee charged." }),
    r({ id: "failed", verdict: "INCONCLUSIVE", reviewedBy: "agent", reason: "Agent could not verify (llm unavailable). No fee charged; developer review needed." }),
    r({ id: "real", verdict: "INCONCLUSIVE", reviewedBy: "agent", reason: "Unclear.", ...checked }),
    r({ id: "sent", verdict: "INCONCLUSIVE", reviewedBy: "developer", ...checked }),
  ];
  const live = groupReports(reports, true);
  assert.deepEqual(live.needsYou.map((x) => x.id), ["real"]);
  assert.deepEqual(live.inProgress.map((x) => x.id), ["sent"]);
  assert.deepEqual(live.settled.map((x) => x.id), ["budget", "ended", "failed"]);
  const ended = groupReports(reports, false);
  assert.deepEqual(ended.needsYou, []);
  assert.deepEqual(ended.inProgress, []);
  assert.equal(ended.settled.length, 5);
});

test("notCheckedReason and reportLabel say why nobody can decide", () => {
  const budget = r({ verdict: "INCONCLUSIVE", reason: "Not verified: campaign budget is used up. No fee charged." });
  assert.equal(notCheckedReason(budget), "the campaign budget was used up when it arrived");
  assert.equal(notCheckedReason(r({ verdict: "INCONCLUSIVE", reason: "Not verified: something new. No fee charged." })), "something new");
  assert.equal(notCheckedReason(r({ verdict: "INCONCLUSIVE", reason: "Agent could not verify (x). No fee charged." })), "the agent failed while checking it");
  assert.equal(notCheckedReason(r({ verdict: "INCONCLUSIVE", reason: "Unclear.", evidence: {} })), null);
  assert.equal(notCheckedReason(r({ verdict: "REPRODUCED" })), null);
  assert.deepEqual(reportLabel(budget), { label: "Not checked", tone: "mute" });
  assert.deepEqual(reportLabel(r({ verdict: "INCONCLUSIVE", evidence: {} }), false), { label: "Not decided", tone: "mute" });
  assert.deepEqual(reportLabel(r({ verdict: "INCONCLUSIVE", evidence: {}, reviewedBy: "developer" }), false).label, "Decision not applied");
  assert.deepEqual(reportLabel(r({ verdict: "INCONCLUSIVE", evidence: {} }), true).label, "Needs your decision");
  assert.match(plainOutcome(budget), /^Not checked: the campaign budget was used up when it arrived\. No fee was charged/);
  assert.match(plainOutcome(r({ verdict: "INCONCLUSIVE", evidence: {} }), false), /campaign ended before anyone decided/);
  assert.match(plainOutcome(r({ verdict: "INCONCLUSIVE", evidence: {}, reviewedBy: "developer" }), false), /was not applied/);
});

test("plainOutcome says the check fee was charged when it was (demo campaign c_78496c865e0b2ac3)", () => {
  assert.equal(
    plainOutcome(r({ verdict: "DUPLICATE", feeUsdc: 0.05 })),
    "A real bug, but another report was paid for it first. The tester was not paid for this one. The 0.05 USDC check fee was charged to your budget.",
  );
  assert.match(plainOutcome(r({ verdict: "DUPLICATE", feeUsdc: 0 })), /Nothing was charged/);
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED", feeUsdc: 0.05 })), /check fee was charged/);
  const waiting = plainOutcome(r({ verdict: "INCONCLUSIVE", evidence: {}, feeUsdc: 0.05 }));
  assert.match(waiting, /not paid or slashed until you decide\. The 0\.05 USDC check fee was charged/);
  assert.doesNotMatch(waiting, /Nobody has been charged/);
  assert.match(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 3, tableUsdc: 3, feeUsdc: 0.05 })), /paid 3\.00 USDC from your budget\. The 0\.05 USDC check fee/);
});

test("moneySummary lists every money movement of a report", () => {
  assert.equal(moneySummary(r({ verdict: "DUPLICATE", feeUsdc: 0.05 })), "Charged the 0.05 USDC check fee to your budget.");
  assert.equal(
    moneySummary(r({ verdict: "REPRODUCED", paidUsdc: 0.863636, feeUsdc: 0.05 })),
    "Paid 0.863636 USDC to the tester. Charged the 0.05 USDC check fee to your budget.",
  );
  assert.equal(moneySummary(r({ verdict: "NOT_REPRODUCED", feeUsdc: 0.05 })), "Took 0.10 USDC of the tester's bond. Charged the 0.05 USDC check fee to your budget.");
  assert.match(
    moneySummary(r({ verdict: "NOT_REPRODUCED", reason: "x (bond was withdrawn before the verdict: nothing to slash, tester blocked)" })),
    /^Nothing was taken from the tester's bond/,
  );
  assert.equal(moneySummary(r({ verdict: "INCONCLUSIVE", feeUsdc: 0 })), "No check fee was charged.");
  assert.equal(moneySummary(r({ verdict: "PENDING", feeUsdc: 0 })), "No money has moved for this report.");
});

test("bondTaken is false when the bond was withdrawn or the slash failed", () => {
  assert.equal(bondTaken(r({ verdict: "NOT_REPRODUCED" })), true);
  assert.equal(bondTaken(r({ verdict: "NOT_REPRODUCED", reason: "(nothing to slash, tester blocked)" })), false);
  assert.equal(bondTaken(r({ verdict: "NOT_REPRODUCED", moneyError: "report fee: x; slash: reverted" })), false);
  assert.equal(bondTaken(r({ verdict: "NOT_REPRODUCED", moneyError: "report fee: x" })), true);
  assert.equal(bondTaken(r({ verdict: "DUPLICATE" })), false);
});

test("a stuck pending report is done, labelled not finished, and says the agent did not finish", () => {
  const stuck = r({ id: "s", verdict: "PENDING", stuck: true });
  const g = groupReports([stuck, r({ id: "p", verdict: "PENDING" })]);
  assert.deepEqual(g.inProgress.map((x) => x.id), ["p"]);
  assert.deepEqual(g.settled.map((x) => x.id), ["s"]);
  assert.deepEqual(reportLabel(stuck), { label: "Not finished", tone: "mute" });
  assert.match(plainOutcome(stuck), /^The agent did not finish checking this report/);
  assert.doesNotMatch(plainOutcome(stuck), /under a minute/);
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

test("a failed report fee does not hide a payout that went through (testnet r_ad1eab0e998ac61a)", () => {
  const s = plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 3, tableUsdc: 3, payoutTx: "0.0.1@1.2", moneyError: "report fee: CONTRACT_REVERT_EXECUTED" }));
  assert.match(s, /^The agent saw the bug too\. The tester was paid 3\.00 USDC/);
  assert.match(s, /check fee could not be charged/);
  assert.match(plainOutcome(r({ verdict: "REPRODUCED", paidUsdc: 0, moneyError: "report fee: x; payout: injected fault: payout" })), /did not go through/);
  assert.equal(moneyFailed(r({ moneyError: "report fee: x; slash: y" }), "slash"), true);
  assert.equal(moneyFailed(r({ moneyError: "report fee: x" }), "payout"), false);
  assert.equal(moneyFailed(r({}), "report fee"), false);
});

test("plainOutcome says the bond was lost only when it really was", () => {
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED" })), /lost 0\.10 USDC of their bond/);
  const withdrawn = plainOutcome(r({ verdict: "NOT_REPRODUCED", reason: "x (bond was withdrawn before the verdict: nothing to slash, tester blocked)" }));
  assert.match(withdrawn, /already withdrawn their bond, so nothing was taken/);
  assert.doesNotMatch(withdrawn, /lost/);
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED", moneyError: "slash: reverted" })), /did not go through/);
});

test("plainOutcome separates the agent's rejection from the developer's", () => {
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED" })), /app worked/);
  assert.match(plainOutcome(r({ verdict: "NOT_REPRODUCED", reviewedBy: "developer" })), /^You rejected/);
});

test("plainOutcome tells the developer nothing moves while a report is inconclusive", () => {
  assert.match(plainOutcome(r({ verdict: "INCONCLUSIVE", evidence: {} })), /Nobody has been charged or paid/);
  assert.match(plainOutcome(r({ verdict: "DUPLICATE", feeUsdc: 0 })), /Nothing was charged/);
  assert.doesNotMatch(plainOutcome(r({ verdict: "DUPLICATE" })), /charged/);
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
