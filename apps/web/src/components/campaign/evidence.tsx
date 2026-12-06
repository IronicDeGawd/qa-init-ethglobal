// What the agent saw when it checked one report: the two step traces side by side, its screenshot, errors and money.
import type { ReactNode } from "react";
import { HashScanLink, Mono, VerdictTag } from "@/components/ui";
import { hashscanTxId, pairSteps, type Report } from "@/lib/developer-api";
import type { Net } from "@/lib/network";
import { plainOutcome, reportLabel, usdcText } from "@/lib/reports";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export function Evidence({
  report,
  net,
  apiBase,
  paidUsdc,
  tableUsdc,
  live,
  verdictsTopicId,
  duplicateTitle,
  onShowReport,
}: {
  report: Report;
  net: Net;
  apiBase: string | null;
  paidUsdc: number;
  tableUsdc: number;
  live: boolean;
  verdictsTopicId?: string;
  duplicateTitle?: string;
  onShowReport: (id: string) => void;
}) {
  const ev = report.evidence;
  const rows = pairSteps(ev);
  const testerErrors = ev?.testerErrors ?? [];
  const agentErrors = ev?.errors ?? [];
  const failed = ev?.failedRequests ?? [];
  const tag = reportLabel(report, live);

  return (
    <article className="flex flex-col gap-5 rounded-xl border border-line bg-panel p-4 sm:p-5" aria-labelledby="evidence-h">
      <header className="flex flex-col gap-2">
        <span className="text-[13px] text-dim">Evidence for the selected report</span>
        <h3 id="evidence-h" className="text-lg font-medium leading-snug">
          {report.title}
        </h3>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <VerdictTag
            verdict={report.verdict}
            severity={report.verdict === "REPRODUCED" ? report.severity : undefined}
            label={tag.label}
            tone={tag.tone}
          />
          {report.reviewedBy === "developer" ? <span className="text-[13px] text-dim">decided by you</span> : null}
        </div>
        <p className="text-sm text-mute">{plainOutcome({ ...report, paidUsdc, tableUsdc }, live)}</p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2">
        <Quote label="The tester expected">{report.expected || "Not filled in."}</Quote>
        <Quote label="The tester saw">{report.actual}</Quote>
      </section>

      {report.reason ? (
        <section className="flex flex-col gap-1">
          <h4 className="text-[13px] font-medium text-mute">What the agent concluded</h4>
          <p className="text-sm">{report.reason}</p>
        </section>
      ) : null}

      {report.duplicateOf ? (
        <p className="text-sm text-mute">
          Same bug as{" "}
          <button type="button" className="text-violet underline-offset-2 hover:underline" onClick={() => onShowReport(report.duplicateOf!)}>
            {duplicateTitle ?? "an earlier report"}
          </button>
          , which was paid first.
        </p>
      ) : null}

      {report.verdict === "PENDING" && !ev ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-sm text-mute">
          The agent is repeating the tester&apos;s steps right now. The steps, a screenshot and any errors appear here when it finishes.
        </p>
      ) : null}

      {rows.length ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-[13px] font-medium text-mute">Step by step: the tester, then the agent doing the same in its own browser</h4>
          <ol className="flex flex-col overflow-hidden rounded-lg border border-line">
            <li className="hidden grid-cols-[28px_1fr_1fr] gap-3 border-b border-line bg-raise px-3 py-2 text-xs font-medium text-dim sm:grid">
              <span aria-hidden />
              <span>What the tester did</span>
              <span>What the agent did</span>
            </li>
            {rows.map((row, i) => (
              <li key={i} className="grid grid-cols-[28px_1fr] gap-x-3 gap-y-1 border-b border-line px-3 py-2 text-sm last:border-b-0 sm:grid-cols-[28px_1fr_1fr]">
                <span className="font-mono text-xs leading-5 text-dim">{i + 1}</span>
                <span>
                  <span className="text-xs text-dim sm:hidden">Tester: </span>
                  {row.tester ?? <span className="text-dim">no matching step</span>}
                </span>
                <span className="col-start-2 sm:col-start-3">
                  <span className="text-xs text-dim sm:hidden">Agent: </span>
                  {row.agent ? (
                    <>
                      <span className="font-mono text-[13px]">{row.agent}</span>
                      {row.agentOk === false ? <span className="block text-[13px] text-wait">This step failed: {row.agentNote}</span> : null}
                    </>
                  ) : (
                    <span className="text-dim">not repeated</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {report.screenshotUrl && apiBase ? (
        <figure className="flex flex-col gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- served by the qa-init API on another host */}
          <img
            src={`${apiBase}${report.screenshotUrl}`}
            alt={`The agent's last screen after repeating the steps for "${report.title}"`}
            loading="lazy"
            // The agent's browser is 1280x720; the size reserves the space so the page does not jump when it loads.
            width={1280}
            height={720}
            className="h-auto w-full rounded-lg border border-line bg-bg"
          />
          <figcaption className="text-[13px] text-dim">The agent&apos;s screen after its last step{ev?.finalUrl ? `, at ${ev.finalUrl}` : ""}.</figcaption>
        </figure>
      ) : report.screenshotUrl ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[13px] text-dim">
          Sample data: on a real campaign the agent&apos;s screenshot is shown here.
        </p>
      ) : null}

      {testerErrors.length || agentErrors.length || failed.length ? (
        <section className="flex flex-col gap-2">
          <h4 className="text-[13px] font-medium text-mute">Errors in the browser console</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <ErrorList label="During the tester's visit" items={testerErrors} />
            <ErrorList label="During the agent's replay" items={agentErrors} />
          </div>
          {failed.length ? <ErrorList label="Network requests that failed during the replay" items={failed} /> : null}
        </section>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-sm">
        <span className="text-mute">
          {paidUsdc > 0 ? (
            <>
              Paid <Mono>{usdcText(paidUsdc)}</Mono> to the tester.
            </>
          ) : report.verdict === "NOT_REPRODUCED" ? (
            "The tester was not paid and lost 0.10 USDC of their bond."
          ) : report.moneyError ? (
            <span className="text-wait">Payment failed: {report.moneyError}</span>
          ) : (
            "No money has moved for this report."
          )}
        </span>
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          {report.payoutTx ? (
            <HashScanLink network={net} kind="transaction" id={hashscanTxId(report.payoutTx)}>
              Payment on HashScan
            </HashScanLink>
          ) : null}
          {report.hcsSeq != null && verdictsTopicId ? (
            <HashScanLink network={net} kind="topic" id={verdictsTopicId}>
              Public verdict record #{report.hcsSeq}
            </HashScanLink>
          ) : report.hcsSeq != null ? (
            <span className="text-mute">Public verdict record #{report.hcsSeq}</span>
          ) : null}
        </span>
      </footer>
    </article>
  );
}

function Quote({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-line bg-bg px-3 py-2.5">
      <span className="text-xs text-dim">{label}</span>
      <p className="text-sm">{children}</p>
    </div>
  );
}

function ErrorList({ label, items }: { label: string; items: string[] }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-dim">{label}</span>
      {items.length ? (
        <ul className={cx("flex flex-col gap-1 rounded-lg border border-[#4a2c2e] bg-[#241a1c] px-3 py-2 font-mono text-[13px] text-no")}>
          {items.map((e, i) => (
            <li key={i} className="break-words">
              {e}
            </li>
          ))}
        </ul>
      ) : (
        <span className="text-[13px] text-mute">None</span>
      )}
    </div>
  );
}
