"use client";
// The stored tester's reports on the chosen network: verdict in words, what happened to their money, the app, and a
// link to the report on its campaign page. The list endpoint is new; an API without it answers 404, read as "not yet".
import Link from "next/link";
import { Card, VerdictTag } from "@/components/ui";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import { useNow } from "@/components/campaign/time";
import { apiBase, withNet, type Net } from "@/lib/network";
import { appLabel, requestJson } from "@/lib/public-api";
import { newestFirst, testerReading, type TesterReport } from "@/lib/tester-reports";
import type { SavedTester } from "@/lib/tester-store";

const getReports = (network: Net, testerId: string) =>
  requestJson<TesterReport[]>(`${apiBase(network)}/api/testers/${encodeURIComponent(testerId)}/reports`);

export function YourReports({ network, saved }: { network: Net; saved: SavedTester | null | undefined }) {
  if (saved === undefined) return null;
  return (
    <Card title="Your reports">
      {saved ? (
        <ReportList network={network} testerId={saved.id} />
      ) : (
        <p className="px-4 py-5 text-sm text-mute">
          Register above and your bug reports on {network} appear here, each with the agent&apos;s verdict and what happened to your money.
        </p>
      )}
    </Card>
  );
}

function ReportList({ network, testerId }: { network: Net; testerId: string }) {
  const data = useLive(() => getReports(network, testerId), `${network}:${testerId}`);
  const now = useNow();

  if (data.state === "loading") return <Loading>Loading your reports from the {network} API.</Loading>;
  if (data.state === "error") {
    if (data.status === 404) {
      return (
        <p className="px-4 py-5 text-sm text-mute">
          Your reports cannot be listed here yet: the {network} API does not offer this list yet. Every verdict is public on the agent&apos;s
          verdicts topic (the link is at the bottom of the{" "}
          <Link className="text-violet underline-offset-2 hover:underline" href={withNet("/books", network)}>
            agent books
          </Link>
          ), and paid bugs and sessions arrive in your account as USDC, which the Earned figure above adds up.
        </p>
      );
    }
    return <ApiDown what="your reports" network={network} error={data.error} status={data.status} onRetry={data.reload} />;
  }
  const reports = newestFirst(data.data);
  if (reports.length === 0) {
    return (
      <p className="px-4 py-5 text-sm text-mute">
        You have not sent a bug report on {network} yet. Send one from the floating button on an app&apos;s tester page; it appears here with
        the agent&apos;s verdict, usually within a minute.
      </p>
    );
  }
  return (
    <ul>
      {reports.map((r) => {
        const reading = testerReading(r, now);
        const app = appLabel(r.appUrl);
        return (
          <li key={r.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 text-sm last:border-b-0">
            <span className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="min-w-0 font-medium break-words">{r.title}</span>
              <VerdictTag verdict={r.verdict} severity={r.verdict === "REPRODUCED" ? r.severity : undefined} label={reading.label} tone={reading.tone} />
            </span>
            <span className="text-[13px] text-mute">{reading.outcome}</span>
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-dim">
              <span className="min-w-0 truncate">
                On <span className="font-mono">{app.host}</span>
              </span>
              <Link
                className="text-violet underline-offset-2 hover:underline"
                href={withNet(`/campaigns/${encodeURIComponent(r.campaignId)}?report=${encodeURIComponent(r.id)}`, network)}
              >
                See it on the campaign page
              </Link>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
