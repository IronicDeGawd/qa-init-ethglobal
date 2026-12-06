"use client";
// "Needs you": reports the agent could not decide, the developer key that lets you decide them, and the two decisions.
import { useEffect, useId, useState } from "react";
import { Button, Usdc } from "@/components/ui";
import { postReview, type AgentInfo, type Campaign, type ReadReport, type Severity } from "@/lib/developer-api";
import type { Net } from "@/lib/network";
import { usdcText } from "@/lib/reports";

const storageKey = (campaignId: string) => `qa-init:dev-key:${campaignId}`;

/** The developer key lives in sessionStorage only: it is gone when the tab closes. */
export function useDevKey(campaignId: string) {
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    // Read after mount: sessionStorage does not exist on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKey(sessionStorage.getItem(storageKey(campaignId)));
  }, [campaignId]);
  const save = (value: string | null) => {
    if (value) sessionStorage.setItem(storageKey(campaignId), value);
    else sessionStorage.removeItem(storageKey(campaignId));
    setKey(value);
  };
  return [key, save] as const;
}

export function DevKeyBox({ devKey, onSave, sample }: { devKey: string | null; onSave: (v: string | null) => void; sample?: boolean }) {
  const [draft, setDraft] = useState("");
  const id = useId();
  if (devKey) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-raise px-4 py-3 text-sm">
        <span className="text-mute">Your developer key is saved in this browser tab. It is forgotten when you close the tab.</span>
        <Button look="quiet" onClick={() => onSave(null)}>
          Forget the key
        </Button>
      </div>
    );
  }
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-[#4b4f8a] bg-[#1c1d33] px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) onSave(draft.trim());
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        Paste your developer key to decide
      </label>
      <p className="text-[13px] text-mute">
        You got this key once, when you created the campaign. It proves the decision comes from you. It stays in this browser tab only.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={sample ? "Sample page: any text works, nothing is sent" : "Developer key"}
          className="min-h-10 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 font-mono text-sm"
        />
        <Button type="submit" disabled={!draft.trim()}>
          Use this key
        </Button>
      </div>
    </form>
  );
}

const SEVERITIES: Severity[] = ["low", "medium", "high"];

export function NeedsYouCard({
  report,
  campaign,
  fees,
  net,
  devKey,
  sample,
  onDecided,
  onShowEvidence,
}: {
  report: ReadReport;
  campaign: Campaign;
  fees: AgentInfo["fees"];
  net: Net;
  devKey: string | null;
  sample?: boolean;
  onDecided: () => void;
  onShowEvidence: () => void;
}) {
  const [severity, setSeverity] = useState<Severity>("medium");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"pay" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<"pay" | "reject" | null>(null);
  const sevId = useId();
  const noteId = useId();
  const pay = campaign.payouts.bug[severity];
  const fee = Math.round(pay * fees.payoutFeeRate * 100) / 100;

  const decide = async (kind: "pay" | "reject") => {
    if (!devKey) return;
    setError(null);
    if (sample) {
      setError("This is the sample page, so nothing was sent. On your own campaign this button sends the decision.");
      return;
    }
    setBusy(kind);
    const problem = await postReview(net, report.id, devKey, {
      decision: kind === "pay" ? "REPRODUCED" : "NOT_REPRODUCED",
      severity: kind === "pay" ? severity : undefined,
      note: note.trim() || undefined,
    });
    setBusy(null);
    if (problem) setError(problem);
    else {
      setSent(kind);
      onDecided();
    }
  };

  if (sent) {
    return (
      <div className="rounded-xl border border-line bg-panel px-4 py-4 text-sm" role="status">
        <b className="font-medium">{report.title}</b>
        <p className="mt-1 text-mute">
          {sent === "pay"
            ? `Decision sent: pay the tester ${pay.toFixed(2)} USDC. The agent makes the payment within about a minute; the report then moves to Done.`
            : `Decision sent: reject. The agent takes ${fees.slashUsdc.toFixed(2)} USDC from the tester's bond within about a minute; the report then moves to Done.`}
        </p>
      </div>
    );
  }

  return (
    <article className="flex flex-col gap-4 rounded-xl border border-line bg-panel px-4 py-4 sm:px-5">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">{report.title}</h3>
        <p className="text-sm text-mute">
          The tester saw: <span className="text-text">{report.actual}</span>
        </p>
        {report.reason ? (
          <p className="text-sm text-mute">
            The agent says: <span className="text-text">{report.reason}</span>
          </p>
        ) : null}
        <p className="text-sm text-mute">
          {report.feeUsdc
            ? `The tester has not been paid or slashed yet. The ${usdcText(report.feeUsdc)} check fee was already charged when the agent checked it. Your decision settles the rest.`
            : "Nobody has been paid or charged for this report. Your decision settles it."}
        </p>
        <button type="button" onClick={onShowEvidence} className="self-start text-sm text-violet underline-offset-2 hover:underline">
          See what the agent saw
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-[minmax(0,180px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={sevId} className="text-[13px] text-mute">
            If it is real, how bad is it?
          </label>
          <select
            id={sevId}
            value={severity}
            onChange={(e) => setSeverity(e.target.value as Severity)}
            className="min-h-10 rounded-lg border border-line bg-bg px-3 text-sm"
          >
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s} ({campaign.payouts.bug[s].toFixed(2)} USDC)
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={noteId} className="text-[13px] text-mute">
            Note for the public record, optional
          </label>
          <input
            id={noteId}
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
            placeholder="For example: confirmed on staging"
            className="min-h-10 min-w-0 rounded-lg border border-line bg-bg px-3 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Button onClick={() => decide("pay")} disabled={!devKey || busy !== null}>
            {busy === "pay" ? "Sending" : `Pay the tester ${pay.toFixed(2)} USDC`}
          </Button>
          <p className="text-[13px] text-mute">
            Counts it as a real {severity} bug. The tester gets <Usdc amount={pay} /> from your budget and the agent takes a{" "}
            <Usdc amount={fee} /> fee ({Math.round(fees.payoutFeeRate * 100)}%).
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Button look="danger" onClick={() => decide("reject")} disabled={!devKey || busy !== null}>
            {busy === "reject" ? "Sending" : "Reject the report"}
          </Button>
          <p className="text-[13px] text-mute">
            Counts it as not a bug. The tester gets nothing and loses <Usdc amount={fees.slashUsdc} /> of their bond, the deposit
            every tester puts down so that fake reports cost them.
          </p>
        </div>
      </div>
      {!devKey ? <p className="text-[13px] text-dim">Paste your developer key above to enable these buttons.</p> : null}
      {error ? (
        <p role="alert" className="text-sm text-no">
          {error}
        </p>
      ) : null}
    </article>
  );
}
