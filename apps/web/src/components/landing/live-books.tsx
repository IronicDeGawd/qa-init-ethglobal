"use client";
// The landing page's books strip: the agent's mainnet numbers, fetched live, never typed in.
import Link from "next/link";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import { booksSentence, fmtUsd, getCampaigns, getPnl, onlyTeamDemoCampaign } from "@/lib/public-api";

export function LiveBooks() {
  const pnl = useLive(
    () => Promise.all([getPnl("mainnet"), getCampaigns("mainnet").catch(() => null)]).then(([p, c]) => ({ ...p, demoOnly: !!c && onlyTeamDemoCampaign(c) })),
    "mainnet",
  );

  if (pnl.state === "loading")
    return (
      <div className="rounded-xl border border-line bg-panel">
        <Loading>Loading the agent&apos;s live numbers from Hedera mainnet.</Loading>
      </div>
    );
  if (pnl.state === "error")
    return (
      <div className="rounded-xl border border-line bg-panel">
        <ApiDown what="the live numbers" network="mainnet" error={pnl.error} status={pnl.status} onRetry={pnl.reload} />
      </div>
    );

  const p = pnl.data;
  const cells = [
    { value: fmtUsd(p.revenueUsd), label: "Revenue", note: "fees and slashed bonds" },
    { value: fmtUsd(p.costsUsd), label: "Costs", note: "model calls and network fees" },
    { value: fmtUsd(p.profitUsd), label: "Profit", note: "revenue minus costs", tone: p.profitUsd >= 0 ? "text-ok" : "text-no" },
    { value: fmtUsd(p.paidToTestersUsd), label: "Paid to testers", note: `${p.reportsVerified} ${p.reportsVerified === 1 ? "report" : "reports"} checked` },
  ];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-lg text-mute">{booksSentence(p, "mainnet")}</p>
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {cells.map((c) => (
          <div key={c.label} className="flex flex-col gap-1 bg-panel px-6 py-5 text-sm text-mute">
            <span>{c.label}</span>
            <b className={"font-mono text-3xl font-medium tracking-tight " + (c.tone ?? "text-text")}>{c.value}</b>
            <span>{c.note}</span>
          </div>
        ))}
      </div>
      <p className="text-sm text-mute">
        Live from the agent&apos;s ledger.
        {p.demoOnly ? " So far all of this came from the team's own demo campaign; no outside developer has paid yet." : ""}{" "}
        <Link href="/books" className="text-violet underline-offset-2 hover:underline">
          Read every entry, with proof on HashScan
        </Link>
      </p>
    </div>
  );
}
