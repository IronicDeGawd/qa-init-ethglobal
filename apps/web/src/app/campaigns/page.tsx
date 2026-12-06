import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/ui";
import { Loading, PageFrame, Problem } from "@/components/campaign/page-states";
import { EndsAt } from "@/components/campaign/time";
import { apiGet, appHost, isLive, listSentence, sortCampaigns, type Campaign, type Report } from "@/lib/developer-api";
import { parseNet, withNet, type Net } from "@/lib/network";
import { groupReports } from "@/lib/reports";

export const metadata: Metadata = { title: "Campaigns" };

export default function CampaignsPage({ searchParams }: PageProps<"/campaigns">) {
  return (
    <Suspense fallback={<Loading what="campaigns" />}>
      <CampaignList searchParams={searchParams} />
    </Suspense>
  );
}

type Row = Campaign & { waiting: number | null };

async function CampaignList({ searchParams }: Pick<PageProps<"/campaigns">, "searchParams">) {
  const net = parseNet((await searchParams).net);
  let campaigns: Campaign[];
  try {
    campaigns = await apiGet<Campaign[]>(net, "/api/campaigns");
  } catch (e) {
    return (
      <Problem title="The campaign list could not be loaded." net={net}>
        The qa-init API on {net} did not answer ({e instanceof Error ? e.message : "unknown error"}). Reload the page in a minute.
      </Problem>
    );
  }
  // Count reports waiting for a decision per campaign, the same way the campaign page groups them: never-checked
  // reports and reports on ended campaigns do not count. A failed count shows as unknown rather than as zero.
  const now = Date.now();
  const rows: Row[] = await Promise.all(
    campaigns.map(async (c) => {
      const reports = await apiGet<Report[]>(net, `/api/campaigns/${encodeURIComponent(c.id)}/reports`).catch(() => null);
      return { ...c, waiting: reports ? groupReports(reports, isLive(c, now)).needsYou.length : null };
    }),
  );
  const sorted = sortCampaigns(rows, now);
  const waiting = rows.reduce((t, r) => t + (r.waiting ?? 0), 0);

  return (
    <PageFrame>
      <header className="flex flex-col gap-3">
        <h1 className="max-w-3xl text-2xl font-medium leading-snug tracking-tight text-balance">{listSentence(rows, waiting, now, net)}</h1>
        <p className="max-w-3xl text-sm text-mute">
          A campaign is a budget you put aside so that testers try your app and get paid for real bugs. This list shows every campaign on {net}:
          anyone can see that a campaign exists and how its budget is used, but only the developer who created it can decide on its reports.
        </p>
        <div className="flex flex-wrap gap-3">
          <ButtonLink href={withNet("/campaigns/new", net)}>Create a campaign</ButtonLink>
          <ButtonLink look="quiet" href={withNet("/campaigns/sample", net)}>
            See a sample campaign
          </ButtonLink>
        </div>
      </header>

      {sorted.length === 0 ? (
        <EmptyList net={net} />
      ) : (
        <ul className="overflow-hidden rounded-xl border border-line bg-panel">
          {sorted.map((c) => (
            <CampaignRow key={c.id} c={c} net={net} live={isLive(c, now)} />
          ))}
        </ul>
      )}
    </PageFrame>
  );
}

function CampaignRow({ c, net, live }: { c: Row; net: Net; live: boolean }) {
  const used = c.budgetUsdc > 0 ? Math.min(100, (c.spentUsdc / c.budgetUsdc) * 100) : 0;
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        href={withNet(`/campaigns/${encodeURIComponent(c.id)}`, net)}
        className="grid gap-x-6 gap-y-2 px-4 py-4 hover:bg-raise/60 sm:px-5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-center"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium">{appHost(c.appUrl)}</span>
          <span className="text-[13px] text-mute">
            <span className={live ? "text-ok" : "text-mute"}>{live ? "Running" : "Ended"}</span>, <EndsAt iso={c.endsAt} />
          </span>
        </span>
        <span className="flex flex-col gap-1.5">
          <span className="text-[13px] text-mute">
            <span className="font-mono text-text">{c.spentUsdc.toFixed(2)}</span> of <span className="font-mono">{c.budgetUsdc.toFixed(2)} USDC</span> used
          </span>
          <span className="block h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
            <span className="block h-full bg-violet" style={{ width: `${used}%` }} />
          </span>
        </span>
        <span className="text-sm md:text-right">
          {c.waiting == null ? (
            <span className="text-dim">Report count unavailable</span>
          ) : c.waiting > 0 ? (
            <span className="text-wait">
              {c.waiting} {c.waiting === 1 ? "report needs" : "reports need"} a decision
            </span>
          ) : (
            <span className="text-mute">Nothing waiting</span>
          )}
        </span>
      </Link>
    </li>
  );
}

function EmptyList({ net }: { net: Net }) {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-dashed border-line px-5 py-8">
      <p className="font-medium">No campaigns on {net} yet.</p>
      <p className="max-w-2xl text-sm text-mute">
        Create one to get real testers on your app: you set what a bug is worth, fund a small budget, and the agent pays testers only for bugs
        it can see itself. {net === "mainnet" ? "Mainnet uses real USDC; try testnet first if you are new." : "Testnet uses play money, so nothing here costs anything."}
      </p>
    </div>
  );
}
