"use client";
// The row of live figures under the hero: the agent's books on the chosen network, fetched live, never typed in.
import Link from "next/link";
import type { ReactNode } from "react";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import { NetMeaning, NetworkSwitch, useNet } from "@/components/net";
import { MONO_LABEL } from "@/components/ui";
import { booksSentence, fmtUsd, getCampaigns, getPnl, onlyTeamDemoCampaign } from "@/lib/public-api";
import { NET_INFO, withNet, type Net } from "@/lib/network";

const NET_NOTE: Record<Net, string> = { testnet: "play money", mainnet: "real USDC" };

// The header strip carries the network switch: it is what the figures below answer to.
function Frame({ net, children }: { net?: Net; children: ReactNode }) {
  return (
    <section aria-labelledby="books-h" className="border border-line bg-panel">
      <div className="flex flex-col gap-3 border-b border-line bg-raise px-4 py-3 md:flex-row md:items-center md:justify-between">
        <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-mute ${MONO_LABEL}`}>
          <h2 id="books-h" className="flex items-center gap-2 text-text">
            <i aria-hidden className="block size-1.5 bg-violet" />
            The agent&apos;s books, live{net ? ` on Hedera ${net}` : ""}
          </h2>
          {net ? (
            <Link href={withNet("/books", net)} className="text-violet underline decoration-violet/35 underline-offset-[3px] hover:decoration-violet">
              Read every entry
            </Link>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:flex-row-reverse">
          <NetworkSwitch />
          <NetMeaning />
        </div>
      </div>
      {children}
    </section>
  );
}

export function LiveBooks() {
  const net = useNet();
  const pnl = useLive(
    () => Promise.all([getPnl(net), getCampaigns(net).catch(() => null)]).then(([p, c]) => ({ ...p, demoOnly: net === "mainnet" && !!c && onlyTeamDemoCampaign(c) })),
    net,
  );

  if (pnl.state === "loading") return <LiveBooksLoading where={`Hedera ${net}`} net={net} />;
  if (pnl.state === "error")
    return (
      <Frame net={net}>
        <ApiDown what="the live numbers" network={net} error={pnl.error} status={pnl.status} onRetry={pnl.reload} />
      </Frame>
    );

  const p = pnl.data;
  const cells: { label: string; value: string; note: string; tone?: string }[] = [
    { label: "Reports checked", value: String(p.reportsVerified), note: "replayed by the agent" },
    { label: "Paid to testers", value: fmtUsd(p.paidToTestersUsd), note: "from developers' budgets" },
    { label: "Revenue", value: fmtUsd(p.revenueUsd), note: "fees and slashed bonds" },
    { label: "Costs", value: fmtUsd(p.costsUsd), note: "model calls and network fees" },
    { label: "Profit", value: fmtUsd(p.profitUsd), note: "revenue minus costs", tone: p.profitUsd >= 0 ? "text-ok" : "text-no" },
    { label: "Network", value: NET_INFO[net].label, note: NET_NOTE[net], tone: net === "mainnet" ? "text-wait" : undefined },
  ];
  return (
    <Frame net={net}>
      <dl className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 xl:grid-cols-6">
        {cells.map((c) => (
          <div key={c.label} className="flex flex-col gap-2 bg-panel px-5 py-5 text-[13px] text-mute">
            <dt className={MONO_LABEL}>{c.label}</dt>
            <dd translate="no" className={"text-[30px] leading-none font-medium tracking-[-0.03em] tabular-nums " + (c.tone ?? "text-text")}>
              {c.value}
            </dd>
            <dd>{c.note}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-3 text-sm text-mute">
        {booksSentence(p, net)}
        {p.demoOnly ? " So far all of this came from the team's own demo campaign; no outside developer has paid yet." : ""}
      </p>
    </Frame>
  );
}

/** Also the Suspense fallback while the network is not known yet. */
export function LiveBooksLoading({ where = "Hedera", net }: { where?: string; net?: Net }) {
  return (
    <Frame net={net}>
      <Loading>Loading the agent&apos;s live numbers from {where}.</Loading>
    </Frame>
  );
}
