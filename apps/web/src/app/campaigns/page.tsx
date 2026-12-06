import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink, RailTag } from "@/components/ui";
import { railOf, showRailTag } from "@/lib/rail";
import { Loading, PageFrame, Problem } from "@/components/campaign/page-states";
import { DeveloperFilter } from "@/components/campaign/developer-filter";
import { EndsAt } from "@/components/campaign/time";
import {
  apiGet,
  appHost,
  campaignsOf,
  isLive,
  listSentence,
  mineSentence,
  parseAccountId,
  sortCampaigns,
  type Campaign,
  type Report,
} from "@/lib/developer-api";
import { parseNet, withNet, type Net } from "@/lib/network";
import { isLocalUrl } from "@/lib/public-api";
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
  const params = await searchParams;
  const net = parseNet(params.net);
  const rawDeveloper = typeof params.developer === "string" ? params.developer : "";
  const developer = parseAccountId(rawDeveloper);
  const invalidDeveloper = rawDeveloper.trim() && !developer ? rawDeveloper.slice(0, 40) : null;
  let campaigns: Campaign[];
  // Set when a developer was named but the API cannot say who funded each campaign yet, so the list is unfiltered.
  let cannotFilter = false;
  try {
    campaigns = await apiGet<Campaign[]>(net, developer ? `/api/campaigns?developer=${encodeURIComponent(developer)}` : "/api/campaigns");
    if (developer) {
      // Rows without the funder: the full list's length tells whether the API filtered (see campaignsOf).
      const needCount = campaigns.length > 0 && !campaigns.some((c) => typeof c.developerAccountId === "string");
      const allCount = needCount ? (await apiGet<Campaign[]>(net, "/api/campaigns").catch(() => null))?.length : undefined;
      const mine = campaignsOf(campaigns, developer, allCount);
      campaigns = mine.list;
      cannotFilter = !mine.filtered;
    }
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
  // Campaigns on a local address (http://127.0.0.1, localhost, private networks) are the team's automated test runs:
  // nobody else can open those apps, so they sit in a collapsed group at the bottom and are left out of the counts.
  const sortedAll = sortCampaigns(rows, now);
  const sorted = sortedAll.filter((c) => !isLocalUrl(c.appUrl));
  const testRuns = sortedAll.filter((c) => isLocalUrl(c.appUrl));
  const waiting = sorted.reduce((t, r) => t + (r.waiting ?? 0), 0);
  const filtered = developer && !cannotFilter;

  return (
    <PageFrame>
      <header className="flex flex-col gap-3">
        <h1 className="max-w-3xl text-2xl font-medium leading-snug tracking-tight text-balance">
          {filtered ? mineSentence(developer, sorted, waiting, now, net, testRuns.length) : listSentence(sorted, waiting, now, net, testRuns.length)}
        </h1>
        {cannotFilter ? (
          <p className="max-w-3xl rounded-lg border border-line bg-raise px-4 py-2.5 text-sm text-mute">
            The qa-init API on {net} cannot look up campaigns by account yet, so this is every campaign, not only those funded by{" "}
            <span className="font-mono text-text">{developer}</span>.
          </p>
        ) : null}
        <p className="max-w-3xl text-sm text-mute">
          A campaign is a budget you put aside so that testers try your app and get paid for real bugs.{" "}
          {filtered
            ? `This list shows only the campaigns that ${developer} funded on ${net}.`
            : `This list shows every campaign on ${net}: anyone can see that a campaign exists and how its budget is used.`}{" "}
          Only the developer who created a campaign can decide on its reports.
        </p>
        <DeveloperFilter key={`${net}:${developer ?? invalidDeveloper ?? ""}`} net={net} current={developer} invalid={invalidDeveloper} />
        <div className="flex flex-wrap gap-3">
          <ButtonLink href={withNet("/campaigns/new", net)}>Create a campaign</ButtonLink>
          <ButtonLink look="quiet" href={withNet("/campaigns/sample", net)}>
            See a sample campaign
          </ButtonLink>
        </div>
      </header>

      {sorted.length === 0 ? (
        filtered ? (
          <div className="flex flex-col gap-3 rounded-xl border border-dashed border-line px-5 py-8">
            <p className="font-medium">No campaign on {net} was funded by {developer}.</p>
            <p className="max-w-2xl text-sm text-mute">
              Check the account id: it is the account that signed the funding in your wallet, on {net}. Campaigns live on one network, so a
              campaign funded on {net === "testnet" ? "mainnet" : "testnet"} shows only there.
            </p>
          </div>
        ) : (
          <EmptyList net={net} />
        )
      ) : (
        <ul className="overflow-hidden rounded-xl border border-line bg-panel">
          {sorted.map((c) => (
            <CampaignRow key={c.id} c={c} net={net} live={isLive(c, now)} />
          ))}
        </ul>
      )}

      {testRuns.length ? (
        <details className="rounded-xl border border-line bg-panel">
          <summary className="flex min-h-12 cursor-pointer items-center gap-2 px-4 text-sm font-medium sm:px-5">
            Test runs <span className="font-mono text-sm font-normal text-dim">{testRuns.length}</span>
          </summary>
          <p className="border-t border-line px-4 py-3 text-sm text-mute sm:px-5">
            Campaigns whose app address only opens on the machine that ran them, such as http://127.0.0.1. They are the team&apos;s
            automated end-to-end runs, kept here because their money moved on {net} for real.
          </p>
          <ul className="border-t border-line">
            {testRuns.map((c) => (
              <CampaignRow key={c.id} c={c} net={net} live={isLive(c, now)} />
            ))}
          </ul>
        </details>
      ) : null}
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
          {showRailTag(net, c) ? <RailTag rail={railOf(c)} /> : null}
          <span className="text-[13px] text-mute">
            <span className={live ? "text-ok" : "text-mute"}>{live ? "Running" : "Ended"}</span>
            {live ? ", " : " "}
            <EndsAt iso={c.endsAt} bareEnded />
          </span>
        </span>
        <span className="flex flex-col gap-1.5">
          <span className="text-[13px] text-mute">
            <span className="font-mono text-text">{c.spentUsdc.toFixed(2)}</span> of{" "}
            <span className="font-mono">{c.budgetUsdc.toFixed(2)} {railOf(c) === "tachi" ? "test USDC" : "USDC"}</span> used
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
