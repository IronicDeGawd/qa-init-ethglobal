import { Suspense } from "react";
import type { Metadata } from "next";
import { CampaignView } from "@/components/campaign/campaign-view";
import { Loading } from "@/components/campaign/page-states";
import { SAMPLE_BUNDLE } from "@/components/campaign/sample-data";
import { parseNet } from "@/lib/network";

export const metadata: Metadata = { title: "Sample campaign" };

/** A labelled sample, so a newcomer can see every state of a campaign before creating one. */
export default function SampleCampaignPage({ searchParams }: PageProps<"/campaigns/sample">) {
  return (
    <Suspense fallback={<Loading what="the sample campaign" />}>
      <Sample searchParams={searchParams} />
    </Suspense>
  );
}

// The page follows the chosen network for its links; the sample's payments are real testnet transactions.
async function Sample({ searchParams }: Pick<PageProps<"/campaigns/sample">, "searchParams">) {
  const net = parseNet((await searchParams).net);
  return <CampaignView bundle={SAMPLE_BUNDLE} net={net} proofNet="testnet" apiBase={null} sample endsInMinutes={41} />;
}
