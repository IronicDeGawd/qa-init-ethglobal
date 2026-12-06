"use client";
// The campaign page, in the order a developer should read it: what is going on, where the money went, what needs
// them, what is being checked, what is done, the evidence for one report, the sessions, and how it all works.
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, RailTag, VerdictTag } from "@/components/ui";
import { railOf, showRailTag, tachiAddressUrl, tachiRail } from "@/lib/rail";
import {
  appHost,
  DEFAULT_FEES,
  durationText,
  isLive,
  paidToTesters,
  readReport,
  sessionLength,
  sessionOutcome,
  sessionPaidUsdc,
  statusSentence,
  type CampaignBundle,
  type ReadReport,
} from "@/lib/developer-api";
import { withNet, type Net } from "@/lib/network";
import { isLocalUrl } from "@/lib/public-api";
import { bondTaken, groupReports, plainOutcome, reportLabel, splitBudget, usdcText, type Tone } from "@/lib/reports";
import { BudgetSplit } from "./budget-split";
import { Evidence } from "./evidence";
import { HowItWorks } from "./how-it-works";
import { DevKeyBox, NeedsYouCard, useDevKey } from "./review";
import { formatWhen, useNow } from "./time";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
const TONE_TEXT: Record<Tone, string> = { ok: "text-ok", no: "text-no", wait: "text-wait", info: "text-info", mute: "text-mute" };

const when = formatWhen;

const hostOf = appHost;

export function CampaignView({
  bundle,
  net,
  apiBase,
  sample,
  proofNet,
  endsInMinutes,
  renderedAt,
  initialReportId,
}: {
  /** A report to open first, from ?report= (the tester's list on /test links here). */
  initialReportId?: string;
  /** When the server fetched the data; used for the first render before the browser clock takes over. */
  renderedAt?: number;
  bundle: CampaignBundle;
  net: Net;
  /** Null on the sample page: there is no API to load screenshots from. */
  apiBase: string | null;
  sample?: boolean;
  /** Sample page only: the network its HashScan proof links live on, since they are real transactions from one run. */
  proofNet?: Net;
  /** Sample page only: end time relative to now, so the sample always reads as live. */
  endsInMinutes?: number;
}) {
  const router = useRouter();
  // Dates are formatted with the browser's locale, so only once mounted (clientNow); logic may use the server time.
  const clientNow = useNow();
  const now = clientNow ?? renderedAt ?? null;
  const { sessions, agent } = bundle;
  const campaign =
    endsInMinutes != null && now != null ? { ...bundle.campaign, endsAt: new Date(now + endsInMinutes * 60_000).toISOString() } : bundle.campaign;
  const fees = agent?.fees ?? DEFAULT_FEES;
  const rail = railOf(campaign);
  const tachi = tachiRail(agent, net);
  // Before the clock is known, assume a funded campaign is live (the server render uses its own time).
  const live = now == null ? campaign.status === "FUNDED" : isLive(campaign, now);
  // Each report's money (paid, payout table, check fee) and whether a pending check is stuck, worked out once.
  const reports = bundle.reports.map((r) => readReport(campaign, r, fees, { live, now: sample ? null : now, sessions }));
  const groups = groupReports(reports, live);
  const [devKey, saveDevKey] = useDevKey(campaign.id);
  const linked = initialReportId && reports.some((r) => r.id === initialReportId) ? initialReportId : null;
  const [selectedId, setSelectedId] = useState<string | null>(
    () => linked ?? (groups.needsYou[0] ?? groups.inProgress[0] ?? groups.settled[0])?.id ?? null,
  );
  const [howOpen, setHowOpen] = useState(false);
  const evidenceRef = useRef<HTMLDivElement>(null);
  const selected = reports.find((r) => r.id === selectedId) ?? null;

  // Opened from a link to one report: bring its evidence into view once.
  useEffect(() => {
    if (linked) evidenceRef.current?.scrollIntoView({ block: "start" });
  }, [linked]);

  // While the agent is still working, refetch now and then so verdicts appear without a manual reload.
  const working = !sample && groups.inProgress.length > 0;
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(t);
  }, [working, router]);

  const showReport = (id: string) => {
    setSelectedId(id);
    // On narrow screens the evidence sits below the list; bring it into view.
    if (window.matchMedia("(max-width: 1279px)").matches) {
      requestAnimationFrame(() => evidenceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  };

  // A local address (127.0.0.1, localhost, a private network) would open the visitor's own machine: never link it.
  const localApp = isLocalUrl(campaign.appUrl);
  const split = splitBudget(campaign.budgetUsdc, campaign.spentUsdc, paidToTesters(campaign, reports, sessions));
  const feeNote = `Fees: the agent charges ${fees.reportFeeUsdc.toFixed(2)} USDC for each report it checks, plus ${Math.round(
    fees.payoutFeeRate * 100,
  )}% on top of each payment to a tester. Both come out of this budget.`;
  // The Tachi escrow has no scheduled refund: the developer (or anyone) calls refund after the end time.
  const endNote = rail === "tachi"
    ? clientNow == null
      ? "Whatever is left when the campaign ends can be refunded to the wallet that funded it."
      : live
        ? `Ends in ${durationText(new Date(campaign.endsAt).getTime() - clientNow)} (${when(campaign.endsAt)}). After that, run the refund command to get whatever is left back.`
        : `Ended ${when(campaign.endsAt)}. Run the refund command to send whatever was left back to the wallet that funded it.`
    : clientNow == null
      ? "Whatever is left when the campaign ends goes back to your wallet by itself."
      : live
        ? `Ends in ${durationText(new Date(campaign.endsAt).getTime() - clientNow)} (${when(campaign.endsAt)}). Whatever is left then goes back to your wallet by itself.`
        : `Ended ${when(campaign.endsAt)}. The escrow sends whatever was left back to the wallet that funded it, by itself.`;

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 py-6 md:px-7 md:py-8">
      {sample ? (
        <p className="rounded-lg border border-line bg-raise px-4 py-2.5 text-[13px] text-mute">
          Sample campaign, the same on both networks. The reports are modelled on a real testnet run, with one waiting and one being checked
          added to show every state. Buttons here do not send anything.
          {proofNet && proofNet !== net ? ` Its HashScan links open that ${proofNet} run, since those payments only exist there.` : ""}
        </p>
      ) : null}

      <header className="flex flex-col gap-3">
        <nav aria-label="Breadcrumb" className="text-[13px] text-mute">
          <Link href={withNet("/campaigns", net)} className="hover:text-text">
            Campaigns
          </Link>{" "}
          / <span className="text-text">{hostOf(campaign.appUrl)}</span>
        </nav>
        <h1 className="max-w-3xl text-2xl font-medium leading-snug tracking-tight text-balance">
          {/* Before the clock is known, assume a funded campaign is live. */}
          {statusSentence(campaign, reports, now ?? Number.NEGATIVE_INFINITY)}
        </h1>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-mute">
          {localApp ? (
            <span>
              Testing <span className="font-mono text-text">{campaign.appUrl}</span>, a local test address that only opened on the machine that
              ran this test
            </span>
          ) : (
            <span>
              Testing{" "}
              <a href={campaign.appUrl} target="_blank" rel="noreferrer" className="text-violet underline-offset-2 hover:underline">
                {campaign.appUrl}
              </a>
            </span>
          )}
          {showRailTag(net, campaign) ? <RailTag rail={rail} /> : null}
          {rail === "tachi" && tachi?.escrow ? (
            <a href={tachiAddressUrl(tachi, tachi.escrow)} target="_blank" rel="noreferrer" className="font-mono text-violet underline-offset-2 hover:underline">
              escrow campaign #{campaign.chainCampaignId} on the Tachi explorer
            </a>
          ) : (
            <span className="font-mono">escrow campaign #{campaign.chainCampaignId}</span>
          )}
          <span className="font-mono">{net}</span>
          <button
            type="button"
            className="text-violet underline-offset-2 hover:underline"
            onClick={() => {
              setHowOpen(true);
              requestAnimationFrame(() => document.getElementById("how-it-works")?.scrollIntoView({ behavior: "smooth", block: "start" }));
            }}
          >
            New here? How this works
          </button>
        </div>
      </header>

      <BudgetSplit
        split={split}
        feeNote={feeNote}
        endNote={endNote}
        currency={rail === "tachi" ? "test USDC" : undefined}
        where={rail === "tachi" ? "in escrow on Tachi Signet" : undefined}
      />

      <section aria-labelledby="needs-h" className="flex flex-col gap-3">
        <SectionHead id="needs-h" title="Needs you" count={groups.needsYou.length}>
          Reports the agent checked but could not decide. The tester is not paid or slashed until you choose; the check fee, if any, was
          already charged when the agent checked the report.
        </SectionHead>
        {groups.needsYou.length ? (
          <>
            <DevKeyBox devKey={devKey} onSave={saveDevKey} sample={sample} />
            {groups.needsYou.map((r) => (
              <NeedsYouCard
                key={r.id}
                report={r}
                campaign={campaign}
                fees={fees}
                net={net}
                devKey={devKey}
                sample={sample}
                onDecided={() => router.refresh()}
                onShowEvidence={() => showReport(r.id)}
              />
            ))}
          </>
        ) : (
          <Empty>
            {live
              ? "Nothing needs you right now. When the agent cannot tell whether a report is a real bug, it waits here for your decision."
              : "Nothing needs you. The campaign has ended, so undecided reports can no longer be paid or rejected; they are listed under Done."}
          </Empty>
        )}
      </section>

      <section aria-labelledby="reports-h" className="flex flex-col gap-3">
        <SectionHead id="reports-h" title="All reports" count={reports.length}>
          Select a report to see what the tester did next to what the agent saw.
          {working ? " This page refreshes itself while the agent is working." : ""}
        </SectionHead>
        {reports.length === 0 ? (
          <Empty>
            No bug reports yet. Testers reach your app through{" "}
            {localApp ? (
              <span className="font-mono text-text">{hostOf(campaign.appUrl)}/tester</span>
            ) : (
              <a className="font-mono text-violet" href={`${campaign.appUrl.replace(/\/$/, "")}/tester`} target="_blank" rel="noreferrer">
                {hostOf(campaign.appUrl)}/tester
              </a>
            )}
            . A report shows up here within seconds and the agent checks it in about a minute.
          </Empty>
        ) : (
          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="flex flex-col gap-4">
              {groups.needsYou.length ? (
                <ReportGroup title="Needs you" reports={groups.needsYou} live={live} selectedId={selectedId} onSelect={showReport} />
              ) : null}
              <ReportGroup
                title="Being checked"
                empty="Nothing is being checked right now."
                reports={groups.inProgress}
                live={live}
                selectedId={selectedId}
                onSelect={showReport}
              />
              <ReportGroup
                title="Done"
                empty="No finished reports yet."
                reports={groups.settled}
                live={live}
                selectedId={selectedId}
                onSelect={showReport}
              />
            </div>
            <div ref={evidenceRef} className="scroll-mt-4 xl:sticky xl:top-4">
              {selected ? (
                <Evidence
                  report={selected}
                  net={proofNet ?? net}
                  apiBase={apiBase}
                  live={live}
                  verdictsTopicId={agent?.verdictsTopicId}
                  duplicateTitle={reports.find((r) => r.id === selected.duplicateOf)?.title}
                  onShowReport={showReport}
                />
              ) : (
                <Empty>Select a report to see its evidence.</Empty>
              )}
            </div>
          </div>
        )}
      </section>

      <section aria-labelledby="sessions-h" className="flex flex-col gap-3">
        <SectionHead id="sessions-h" title="Sessions" count={sessions.length}>
          A session is one visit by a tester through your private /tester link. When it ends, the agent looks at what they did: a genuine look
          around earns the session reward of {campaign.payouts.session.toFixed(2)} USDC from your budget; very short or repetitive visits earn
          nothing.
        </SectionHead>
        {sessions.length ? (
          <Card>
            <div className="hidden grid-cols-[1.1fr_0.9fr_0.7fr_0.6fr_1.6fr_0.7fr] gap-4 border-b border-line px-4 py-2.5 text-xs font-medium text-dim lg:grid">
              <span>Tester</span>
              <span>Started</span>
              <span>Length</span>
              <span>Events</span>
              <span>Reward decision</span>
              <span className="text-right">Reward</span>
            </div>
            <ul>
              {sessions.map((s) => {
                const out = sessionOutcome(s, campaign.payouts.session);
                const paid = sessionPaidUsdc(campaign, s);
                return (
                  <li
                    key={s.id}
                    className="grid grid-cols-2 gap-x-4 gap-y-1 border-b border-line px-4 py-3 text-sm last:border-b-0 lg:grid-cols-[1.1fr_0.9fr_0.7fr_0.6fr_1.6fr_0.7fr] lg:items-center"
                  >
                    <span className="font-mono text-[13px]">{s.testerId}</span>
                    <span className="text-right text-mute lg:text-left">{clientNow == null ? "" : when(s.startedAt)}</span>
                    <span className="text-mute">{sessionLength(s) ?? "still open"}</span>
                    <span className="text-right text-mute lg:text-left">
                      {s.eventCount}
                      <span className="lg:hidden"> events</span>
                    </span>
                    <span className="col-span-2 lg:col-span-1">
                      <span className={cx("font-mono text-xs font-medium", TONE_TEXT[out.tone])}>{out.label}</span>
                      <span className="block text-[13px] text-mute">{out.detail}</span>
                    </span>
                    <span className={cx("col-span-2 font-mono lg:col-span-1 lg:text-right", paid ? "text-ok" : "text-mute")}>
                      {paid ? `+${paid.toFixed(2)} USDC` : "0.00 USDC"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        ) : (
          <Empty>No sessions yet. They appear here when a tester opens your app through the /tester link.</Empty>
        )}
      </section>

      <HowItWorks fees={fees} open={howOpen} onToggle={setHowOpen} />
    </div>
  );
}

function SectionHead({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h2 id={id} className="flex items-baseline gap-2 text-lg font-medium">
        {title}
        <span className="font-mono text-sm font-normal text-dim">{count}</span>
      </h2>
      <p className="max-w-3xl text-sm text-mute">{children}</p>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-line px-4 py-5 text-sm text-mute">{children}</p>;
}

function ReportGroup({
  title,
  empty,
  reports,
  live,
  selectedId,
  onSelect,
}: {
  title: string;
  empty?: string;
  reports: ReadReport[];
  live: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Card title={title} aside={`${reports.length}`}>
      {reports.length ? (
        <ul>
          {reports.map((r) => {
            const paid = r.paidUsdc;
            const on = r.id === selectedId;
            const tag = reportLabel(r, live);
            return (
              <li key={r.id} className="border-b border-line last:border-b-0">
                <button
                  type="button"
                  onClick={() => onSelect(r.id)}
                  aria-current={on ? "true" : undefined}
                  className={cx(
                    "grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-4 py-3 text-left text-sm",
                    on ? "bg-raise shadow-[inset_2px_0_0_var(--color-violet)]" : "hover:bg-raise/60",
                  )}
                >
                  <span className="font-medium">{r.title}</span>
                  <span className={cx("font-mono text-[13px]", paid ? "text-ok" : bondTaken(r) ? "text-no" : "text-mute")}>
                    {paid ? `+${usdcText(paid)}` : bondTaken(r) ? "bond -0.10" : ""}
                  </span>
                  <span className="col-span-2">
                    <VerdictTag verdict={r.verdict} severity={r.verdict === "REPRODUCED" ? r.severity : undefined} label={tag.label} tone={tag.tone} />
                  </span>
                  <span className="col-span-2 text-[13px] text-mute">{plainOutcome(r, live)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="px-4 py-3 text-sm text-mute">{empty}</p>
      )}
    </Card>
  );
}
