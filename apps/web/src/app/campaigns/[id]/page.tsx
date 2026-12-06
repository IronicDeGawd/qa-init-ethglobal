import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink } from "@/components/ui";
import { CampaignView } from "@/components/campaign/campaign-view";
import { Loading, Problem } from "@/components/campaign/page-states";
import { loadCampaign, type CampaignBundle } from "@/lib/developer-api";
import { apiBase, otherNet, parseNet, withNet } from "@/lib/network";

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
  const net = parseNet((await searchParams).net);
  const other = otherNet(net);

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
  if (!bundle) {
    return (
      <Problem
        title={`There is no campaign with this id on ${net}.`}
        net={net}
        action={<ButtonLink href={withNet(`/campaigns/${encodeURIComponent(id)}`, other)}>Look on {other}</ButtonLink>}
      >
        Campaigns live on one network. If you created it on {other}, switch the network at the top. Want to see what a campaign page
        looks like? Open the{" "}
        <Link className="text-violet underline-offset-2 hover:underline" href={withNet("/campaigns/sample", net)}>
          sample campaign
        </Link>
        .
      </Problem>
    );
  }
  return <CampaignView bundle={bundle} net={net} apiBase={apiBase(net)} renderedAt={Date.now()} />;
}
