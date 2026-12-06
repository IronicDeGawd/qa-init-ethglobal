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
  /** What the tester was really paid for this report (may be less than the payout table when the budget ran low). */
  paidUsdc?: number;
  /** What the campaign's payout table says this report's severity is worth. */
  tableUsdc?: number;
  /** The report fee really charged to the developer's budget: 0 when none, undefined when unknown. */
  feeUsdc?: number;
  moneyError?: string;
  /** The payout transaction, when a payment to the tester went through. */
  payoutTx?: string;
  /** What the agent recorded while checking; absent when it never ran the check. */
  evidence?: unknown;
  /** A pending report the agent is never going to finish (campaign ended, or far too old). */
  stuck?: boolean;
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

/** Rounds to whole micro-USDC (USDC has 6 decimals on Hedera), dropping float noise such as 0.9999996000000001. */
export const toMicro = (n: number) => Math.round(n * 1e6) / 1e6;

/** Decimals needed to show an amount exactly: at least 2, at most 6. */
export function decimalsFor(n: number): number {
  const v = toMicro(Math.abs(n));
  for (let d = 2; d < 6; d++) if (Math.abs(Math.round(v * 10 ** d) - v * 10 ** d) < 1e-6) return d;
  return 6;
}

/** "3.00", "0.863636": two decimals unless that would hide part of the amount. */
export const amountText = (n: number, decimals = decimalsFor(n)) => toMicro(n).toFixed(decimals);
export const usdcText = (n: number) => `${amountText(n)} USDC`;
const usdc = usdcText;

/** " The 0.05 USDC check fee was charged to your budget." when it was; nothing when it was not or is unknown. */
const feeClause = (r: ReportLike) => (r.feeUsdc ? ` The ${usdc(r.feeUsdc)} check fee was charged to your budget.` : "");

/** One sentence a first-time developer can act on: what the agent found and what happened to the money. */
export function plainOutcome(r: ReportLike, live = true): string {
  switch (r.verdict) {
    case "PENDING":
      return r.stuck
        ? "The agent did not finish checking this report, so it has no verdict and the tester was not paid."
        : "The agent is repeating the tester's steps in its own browser. This usually takes under a minute.";
    case "REPRODUCED": {
      // Check the payout itself first: a failed report fee must not hide a payment that went through.
      if (moneyFailed(r, "payout") && !r.payoutTx) return "The agent saw the bug, but the payment did not go through. It needs a manual look.";
      const feeFailed = moneyFailed(r, "report fee") ? " The check fee could not be charged; it needs a manual look." : "";
      if (!r.paidUsdc) return `The agent saw the bug, but the budget was used up, so the tester was not paid.${feeClause(r)}${feeFailed}`;
      const capped = r.tableUsdc != null && toMicro(r.paidUsdc) < toMicro(r.tableUsdc);
      return `The agent saw the bug too. The tester was paid ${usdc(r.paidUsdc)} from your budget${
        r.reviewedBy === "developer" ? " after your review" : ""
      }.${capped ? ` That is less than the ${usdc(r.tableUsdc!)} in your payout table, because the budget was running low.` : ""}${feeClause(r)}${feeFailed}`;
    }
    case "NOT_REPRODUCED": {
      const who = r.reviewedBy === "developer" ? "You rejected this report." : "The agent repeated the steps and the app worked.";
      const bond = bondTaken(r)
        ? " The tester lost 0.10 USDC of their bond."
        : /nothing to slash/i.test(r.reason ?? "")
          ? " The tester had already withdrawn their bond, so nothing was taken; they are blocked from new sessions instead."
          : " Taking 0.10 USDC of the tester's bond did not go through; it needs a manual look.";
      return `${who}${bond}${feeClause(r)}`;
    }
    case "INCONCLUSIVE": {
      const notChecked = notCheckedReason(r);
      if (notChecked) return `Not checked: ${notChecked}. No fee was charged and the tester was neither paid nor slashed.`;
      if (r.reviewedBy === "developer") {
        return live
          ? `Your decision is being applied.${feeClause(r)}`
          : `You sent a decision, but the campaign has ended and it was not applied. The tester was neither paid nor slashed.${feeClause(r)}`;
      }
      if (!live) {
        return `The agent could not tell if this is a bug, and the campaign ended before anyone decided. The tester was neither paid nor slashed.${feeClause(r)}`;
      }
      return r.feeUsdc
        ? `The agent could not tell if this is a bug. The tester is not paid or slashed until you decide.${feeClause(r)}`
        : "The agent could not tell if this is a bug. Nobody has been charged or paid until you decide.";
    }
    case "DUPLICATE":
      return r.feeUsdc
        ? `A real bug, but another report was paid for it first. The tester was not paid for this one.${feeClause(r)}`
        : r.feeUsdc === 0
          ? "A real bug, but another report was paid for it first. Nothing was charged for this one."
          : "A real bug, but another report was paid for it first. The tester was not paid for this one.";
  }
}

/** True when the agent's money error says this step failed. It writes "report fee: …", "payout: …" or "slash: …", joined by "; ". */
export function moneyFailed(r: Pick<ReportLike, "moneyError">, step: "report fee" | "payout" | "slash"): boolean {
  return new RegExp(`(^|;\\s*)${step}:`, "i").test(r.moneyError ?? "");
}

/** True when a rejected report really cost the tester part of their bond (not when it was withdrawn or the slash failed). */
export function bondTaken(r: Pick<ReportLike, "verdict" | "reason" | "moneyError">): boolean {
  return r.verdict === "NOT_REPRODUCED" && !/nothing to slash/i.test(r.reason ?? "") && !moneyFailed(r, "slash");
}

/** Every money movement for one report, in short sentences, for the foot of its evidence. */
export function moneySummary(r: ReportLike): string {
  const parts: string[] = [];
  if (r.paidUsdc) parts.push(`Paid ${usdc(r.paidUsdc)} to the tester.`);
  if (r.verdict === "NOT_REPRODUCED") {
    if (bondTaken(r)) parts.push("Took 0.10 USDC of the tester's bond.");
    else if (/nothing to slash/i.test(r.reason ?? "")) parts.push("Nothing was taken from the tester's bond: it had already been withdrawn.");
  }
  if (r.feeUsdc) parts.push(`Charged the ${usdc(r.feeUsdc)} check fee to your budget.`);
  else if (r.feeUsdc === 0 && r.verdict !== "PENDING") parts.push("No check fee was charged.");
  return parts.length ? parts.join(" ") : "No money has moved for this report.";
}

/**
 * Why an undecided report was never checked by the agent, in words, or null when it was checked. The agent writes
 * "Not verified: <why>. No fee charged." when the campaign had ended or run dry, and "Agent could not verify (...)"
 * when it failed itself; neither leaves any evidence.
 */
export function notCheckedReason(r: Pick<ReportLike, "verdict" | "reason" | "reviewedBy" | "evidence">): string | null {
  if (r.verdict !== "INCONCLUSIVE") return null;
  const reason = (r.reason ?? "").trim();
  if (/^Not verified: campaign has ended/i.test(reason)) return "the campaign had already ended when it arrived";
  if (/^Not verified: campaign budget is used up/i.test(reason)) return "the campaign budget was used up when it arrived";
  const other = /^Not verified:\s*(.+?)\.?(?:\s*No fee charged\.?)?$/i.exec(reason);
  if (other) return other[1].charAt(0).toLowerCase() + other[1].slice(1);
  if (/^Agent could not verify/i.test(reason)) return "the agent failed while checking it";
  if (r.reviewedBy !== "developer" && !r.evidence) return "the agent has no record of checking it";
  return null;
}

/** The short label next to a report. Differs from the verdict only for reports nobody can act on or finish any more. */
export function reportLabel(r: ReportLike, live = true): { label: string; tone: Tone } {
  if (r.verdict === "PENDING" && r.stuck) return { label: "Not finished", tone: "mute" };
  if (r.verdict === "INCONCLUSIVE") {
    if (notCheckedReason(r)) return { label: "Not checked", tone: "mute" };
    if (!live) return { label: r.reviewedBy === "developer" ? "Decision not applied" : "Not decided", tone: "mute" };
  }
  return { label: VERDICT_LABEL[r.verdict], tone: VERDICT_TONE[r.verdict] };
}

export type ReportGroups<T extends ReportLike> = { needsYou: T[]; inProgress: T[]; settled: T[] };

/**
 * Groups reports by what the developer has to do about them, in the order they should read the page. Only an
 * undecided report that the agent really checked, on a campaign that is still live, needs the developer: a decision on
 * anything else would pay or slash for a report nobody checked, or fail because the escrow has closed.
 */
export function groupReports<T extends ReportLike>(reports: readonly T[], live = true): ReportGroups<T> {
  const groups: ReportGroups<T> = { needsYou: [], inProgress: [], settled: [] };
  for (const r of reports) {
    if (r.verdict === "INCONCLUSIVE") {
      if (r.reviewedBy === "developer") (live ? groups.inProgress : groups.settled).push(r);
      else if (live && !notCheckedReason(r)) groups.needsYou.push(r);
      else groups.settled.push(r);
    } else if (r.verdict === "PENDING" && !r.stuck) groups.inProgress.push(r);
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
  // Work in whole micro-USDC so the three parts add up to the total exactly once printed.
  const total = toMicro(Math.max(budgetUsdc, 0));
  const spent = Math.min(toMicro(Math.max(spentUsdc, 0)), total);
  const paidToTesters = Math.min(toMicro(Math.max(paidToTestersUsdc, 0)), spent);
  return { paidToTesters, fees: toMicro(spent - paidToTesters), left: toMicro(total - spent), total };
}

/** One number of decimals for every part of a split, enough to show each exactly, so the printed parts add up. */
export function splitDecimals(s: BudgetSplit): number {
  return Math.max(decimalsFor(s.paidToTesters), decimalsFor(s.fees), decimalsFor(s.left), decimalsFor(s.total));
}
