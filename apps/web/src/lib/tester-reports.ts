// The tester's own reports, read from their side: what the agent decided and what happened to their money.
// Kept free of React so it can be unit-tested with `node --test`.
import { cappedPaidUsdc, STUCK_AFTER_MS, type Report } from "./developer-api.ts";
import { bondTaken, moneyFailed, notCheckedReason, usdcText, type Tone } from "./reports.ts";

/** One report from GET /api/testers/:id/reports: a campaign report plus where it was sent. */
export type TesterReport = Report & { campaignId: string; appUrl: string };

export type TesterReading = { label: string; tone: Tone; outcome: string };

/**
 * What the tester was paid for a report: the API's `paidUsdc`, else the capped amount in the agent's "budget low" note.
 * Null when a payout went through but its amount is unknown (an older report, without the campaign's payout table).
 */
export function testerPaidUsdc(r: Pick<Report, "verdict" | "paidUsdc" | "payoutTx" | "reason">): number | null {
  if (typeof r.paidUsdc === "number" && Number.isFinite(r.paidUsdc)) return Math.max(r.paidUsdc, 0);
  if (r.verdict !== "REPRODUCED" || !r.payoutTx) return 0;
  return cappedPaidUsdc(r.reason);
}

/** The verdict in words and what happened to the tester's money, for the list on /test. */
export function testerReading(r: Report, now: number | null, slashUsdc = 0.1): TesterReading {
  const slash = usdcText(slashUsdc);
  switch (r.verdict) {
    case "PENDING": {
      const since = Date.parse(r.createdAt ?? "");
      if (now != null && Number.isFinite(since) && now - since > STUCK_AFTER_MS) {
        return { label: "Not finished", tone: "mute", outcome: "The agent did not finish checking it, so it has no verdict. Nothing was paid or taken." };
      }
      return { label: "Being checked", tone: "info", outcome: "The agent is repeating your steps in its own browser. This usually takes under a minute." };
    }
    case "REPRODUCED": {
      if (moneyFailed(r, "payout") && !r.payoutTx) {
        return { label: "Reproduced", tone: "wait", outcome: "The agent saw the bug, but the payment to you did not go through. The qa-init team has to look at it." };
      }
      const paid = testerPaidUsdc(r);
      const by = r.reviewedBy === "developer" ? "The developer confirmed the bug" : "The agent saw the bug too";
      if (paid === null) return { label: "Reproduced", tone: "ok", outcome: `${by}. You were paid for it in USDC.` };
      if (paid === 0) return { label: "Reproduced", tone: "mute", outcome: `${by}, but the campaign budget was used up, so you were not paid.` };
      const capped = cappedPaidUsdc(r.reason) != null ? " That is less than the campaign's payout table, because its budget was running low." : "";
      return { label: "Reproduced", tone: "ok", outcome: `${by}. You were paid ${usdcText(paid)}.${capped}` };
    }
    case "NOT_REPRODUCED": {
      const who = r.reviewedBy === "developer" ? "The developer rejected it." : "The agent repeated your steps and the app worked.";
      if (bondTaken(r)) return { label: "Not reproduced", tone: "no", outcome: `${who} ${slash} of your bond was kept.` };
      if (/nothing to slash/i.test(r.reason ?? "")) {
        return { label: "Not reproduced", tone: "no", outcome: `${who} Your bond had already been withdrawn, so nothing was taken; you are blocked from new sessions.` };
      }
      return { label: "Not reproduced", tone: "no", outcome: `${who} Taking ${slash} of your bond did not go through, so nothing was taken.` };
    }
    case "INCONCLUSIVE": {
      const notChecked = notCheckedReason(r);
      if (notChecked) return { label: "Not checked", tone: "mute", outcome: `Not checked: ${notChecked}. You were neither paid nor charged.` };
      if (r.reviewedBy === "developer") return { label: "Decision sent", tone: "info", outcome: "The developer has decided; the agent is applying it." };
      return { label: "Developer decides", tone: "wait", outcome: "The agent could not tell if this is a bug, so the developer decides. Nothing has been paid or taken yet." };
    }
    case "DUPLICATE":
      return { label: "Duplicate", tone: "mute", outcome: "A real bug, but someone else reported it first and was paid for it. Nothing was paid to you or taken." };
  }
}

/** Newest first, by `createdAt` when present; otherwise the order the API sent. */
export function newestFirst<T extends Pick<Report, "createdAt">>(list: readonly T[]): T[] {
  return list
    .map((r, i) => ({ r, i, t: Date.parse(r.createdAt ?? "") }))
    .sort((a, b) => (Number.isFinite(a.t) && Number.isFinite(b.t) && a.t !== b.t ? b.t - a.t : a.i - b.i))
    .map((x) => x.r);
}
