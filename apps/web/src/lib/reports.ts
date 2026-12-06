// Plain-language reading of reports, shared by every screen that lists them.
// Kept free of React and of runtime imports so it can be unit-tested with `node --test`.

export type Verdict = "PENDING" | "REPRODUCED" | "NOT_REPRODUCED" | "INCONCLUSIVE" | "DUPLICATE";
export type Severity = "low" | "medium" | "high";

export type ReportLike = {
  id: string;
  title: string;
  verdict: Verdict;
  severity?: Severity;
  reason?: string;
  reviewedBy?: "agent" | "developer";
  paidUsdc?: number;
  moneyError?: string;
};

export type Tone = "ok" | "no" | "wait" | "info" | "mute";

export const VERDICT_LABEL: Record<Verdict, string> = {
  PENDING: "Being checked",
  REPRODUCED: "Reproduced",
  NOT_REPRODUCED: "Not reproduced",
  INCONCLUSIVE: "Needs your decision",
  DUPLICATE: "Duplicate",
};

export const VERDICT_TONE: Record<Verdict, Tone> = {
  PENDING: "info",
  REPRODUCED: "ok",
  NOT_REPRODUCED: "no",
  INCONCLUSIVE: "wait",
  DUPLICATE: "mute",
};

const usdc = (n: number) => `${n.toFixed(2)} USDC`;

/** One sentence a first-time developer can act on: what the agent found and what happened to the money. */
export function plainOutcome(r: ReportLike): string {
  switch (r.verdict) {
    case "PENDING":
      return "The agent is repeating the tester's steps in its own browser. This usually takes under a minute.";
    case "REPRODUCED":
      if (r.moneyError) return "The agent saw the bug, but the payment did not go through. It needs a manual look.";
      if (!r.paidUsdc) return "The agent saw the bug, but the budget was used up, so the tester was not paid.";
      return `The agent saw the bug too. The tester was paid ${usdc(r.paidUsdc)} from your budget${
        r.reviewedBy === "developer" ? " after your review" : ""
      }.`;
    case "NOT_REPRODUCED":
      return r.reviewedBy === "developer"
        ? "You rejected this report. The tester lost 0.10 USDC of their bond."
        : "The agent repeated the steps and the app worked. The tester lost 0.10 USDC of their bond.";
    case "INCONCLUSIVE":
      return r.reviewedBy === "developer"
        ? "Your decision is being applied."
        : "The agent could not tell if this is a bug. Nobody has been charged or paid until you decide.";
    case "DUPLICATE":
      return "A real bug, but another report was paid for it first. Nothing was charged for this one.";
  }
}

export type ReportGroups<T extends ReportLike> = { needsYou: T[]; inProgress: T[]; settled: T[] };

/** Groups reports by what the developer has to do about them, in the order they should read the page. */
export function groupReports<T extends ReportLike>(reports: readonly T[]): ReportGroups<T> {
  const groups: ReportGroups<T> = { needsYou: [], inProgress: [], settled: [] };
  for (const r of reports) {
    if (r.verdict === "INCONCLUSIVE" && r.reviewedBy !== "developer") groups.needsYou.push(r);
    else if (r.verdict === "PENDING" || r.verdict === "INCONCLUSIVE") groups.inProgress.push(r);
    else groups.settled.push(r);
  }
  return groups;
}

export type BudgetSplit = { paidToTesters: number; fees: number; left: number; total: number };

/**
 * Splits a campaign budget into what went to testers, what went to the agent as fees, and what is left.
 * Fees are whatever was spent that did not reach testers. Values are clamped so the parts never exceed the total.
 */
export function splitBudget(budgetUsdc: number, spentUsdc: number, paidToTestersUsdc: number): BudgetSplit {
  const total = Math.max(budgetUsdc, 0);
  const spent = Math.min(Math.max(spentUsdc, 0), total);
  const paidToTesters = Math.min(Math.max(paidToTestersUsdc, 0), spent);
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return { paidToTesters: round(paidToTesters), fees: round(spent - paidToTesters), left: round(total - spent), total };
}
