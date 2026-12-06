"use client";
import { Card, RailTag } from "@/components/ui";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import { appLabel, budgetLeft, fmtUsdc, getCampaigns, getTester, openCampaigns, testerRouteUrl, timeLeft } from "@/lib/public-api";
import type { Net } from "@/lib/network";
import { railOf, showRailTag, tachiTesterHint } from "@/lib/rail";
import type { SavedTester } from "@/lib/tester-store";

const COLS = "md:grid-cols-[minmax(0,1.6fr)_5rem_minmax(0,1.3fr)_6.5rem_5rem_auto]";

export function OpenCampaigns({ network, saved }: { network: Net; saved?: SavedTester | null }) {
  const campaigns = useLive(() => getCampaigns(network), network);
  const open = campaigns.state === "ok" ? openCampaigns(campaigns.data) : [];
  // The tester's Tachi address and bond, read only when a Tachi campaign is open, for the hint under it.
  const anyTachi = open.some((c) => railOf(c) === "tachi");
  const testerId = anyTachi && saved ? saved.id : null;
  const tester = useLive(() => (testerId ? getTester(network, testerId) : Promise.resolve(null)), `${network}:${testerId}`);
  let tachiHint: string | null = null;
  if (anyTachi && saved === null) tachiHint = tachiTesterHint(null);
  else if (anyTachi && saved && tester.state === "ok") tachiHint = tachiTesterHint(tester.data);

  return (
    <Card title="Open campaigns" aside={campaigns.state === "ok" ? `${open.length} open on ${network}` : undefined}>
      {campaigns.state === "loading" ? (
        <Loading>Loading campaigns from the {network} API.</Loading>
      ) : campaigns.state === "error" ? (
        <ApiDown what="campaigns" network={network} error={campaigns.error} status={campaigns.status} onRetry={campaigns.reload} />
      ) : open.length === 0 ? (
        <p className="px-4 py-5 text-sm text-mute">
          No campaign is open on {network} right now.{" "}
          {campaigns.data.length > 0
            ? `All ${campaigns.data.length} on record have ended, run out of budget, or point at an address only their developer can open.`
            : "None has been created yet."}{" "}
          New ones appear here as soon as a developer funds one. Register and stake your bond meanwhile, so you can start straight away.
        </p>
      ) : (
        <div role="table" aria-label="Open campaigns">
          <div role="row" className={`hidden gap-4 border-b border-line px-4 py-2.5 text-[13px] text-mute md:grid ${COLS}`}>
            <span role="columnheader">App</span>
            <span role="columnheader">Per session</span>
            <span role="columnheader">Per bug: low / medium / high</span>
            <span role="columnheader">Budget left</span>
            <span role="columnheader">Ends in</span>
            <span role="columnheader">
              <span className="sr-only">Start</span>
            </span>
          </div>
          {open.map((c) => {
            const app = appLabel(c.appUrl);
            const b = c.payouts.bug;
            return (
              <div role="row" key={c.id} className={`grid grid-cols-1 gap-1.5 border-b border-line px-4 py-3 text-sm last:border-b-0 md:items-center md:gap-4 ${COLS}`}>
                <span role="cell" className="flex min-w-0 flex-col">
                  <span>{app.name}</span>
                  <span className="truncate font-mono text-[13px] text-mute">{app.host}</span>
                  {showRailTag(network, c) ? <RailTag rail={railOf(c)} /> : null}
                  {tachiHint && railOf(c) === "tachi" ? <span className="text-[13px] text-wait">{tachiHint}</span> : null}
                </span>
                <span role="cell" className="font-mono">
                  <span className="text-mute md:hidden">Per session </span>
                  {c.payouts.session > 0 ? c.payouts.session.toFixed(2) : <span className="text-mute">none</span>}
                </span>
                <span role="cell" className="font-mono">
                  <span className="text-mute md:hidden">Per bug </span>
                  {b.low.toFixed(2)} / {b.medium.toFixed(2)} / {b.high.toFixed(2)}
                </span>
                <span role="cell" className="font-mono">
                  <span className="text-mute md:hidden">Budget left </span>
                  {fmtUsdc(budgetLeft(c))}
                </span>
                <span role="cell">
                  <span className="text-mute md:hidden">Ends in </span>
                  {timeLeft(c.endsAt)}
                </span>
                <span role="cell">
                  <a
                    href={testerRouteUrl(c.appUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-10 items-center justify-center gap-3 bg-ink px-3.5 font-mono text-[12px] font-medium tracking-[0.08em] text-white uppercase before:block before:size-1.5 before:bg-current hover:bg-violet"
                  >
                    Start session<span className="sr-only"> on {app.name} (opens in a new tab)</span>
                  </a>
                </span>
              </div>
            );
          })}
        </div>
      )}
      <p className="border-t border-line px-4 py-3 text-[13px] text-dim">
        Start session opens the app&apos;s private /tester page. Paste your tester id and key there; only that session is recorded.
        Amounts are in USDC.
      </p>
    </Card>
  );
}
