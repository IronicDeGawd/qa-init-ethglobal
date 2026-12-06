import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CampaignView } from "@/components/campaign/campaign-view";
import { Loading, Problem } from "@/components/campaign/page-states";
import { loadCampaign, type CampaignBundle } from "@/lib/developer-api";
import { apiBase, parseNet } from "@/lib/network";

export const metadata: Metadata = { title: "Campaign" };

export default function CampaignPage({ params, searchParams }: PageProps<"/campaigns/[id]">) {
  return (
    <Suspense fallback={<Loading what="the campaign" />}>
      <Campaign params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Campaign({ params, searchParams }: Pick<PageProps<"/campaigns/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const query = await searchParams;
  const net = parseNet(query.net);
  // ?report=r_… (from a tester's list on /test) opens that report's evidence.
  const reportId = typeof query.report === "string" ? query.report : undefined;

  let bundle: CampaignBundle | null;
  try {
    bundle = await loadCampaign(net, id);
  } catch (e) {
    return (
      <Problem title="The campaign could not be loaded." net={net}>
        The qa-init API on {net} did not answer ({e instanceof Error ? e.message : "unknown error"}). Your campaign and its money are not
        affected; the escrow keeps running on its own. Reload the page in a minute.
      </Problem>
    );
  }
  // The not-found UI (./not-found.tsx) explains it. With Cache Components the shell has already started a 200 response,
  // so Next keeps that status and marks the page noindex (docs: file-conventions/loading.md, "Status codes").
  if (!bundle) notFound();
  return <CampaignView bundle={bundle} net={net} apiBase={apiBase(net)} renderedAt={Date.now()} initialReportId={reportId} />;
}
