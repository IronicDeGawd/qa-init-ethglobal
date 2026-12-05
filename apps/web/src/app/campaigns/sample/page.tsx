import type { Metadata } from "next";
import { CampaignView } from "@/components/campaign/campaign-view";
import { SAMPLE_BUNDLE } from "@/components/campaign/sample-data";

export const metadata: Metadata = { title: "Sample campaign" };

/** A labelled sample, so a newcomer can see every state of a campaign before creating one. */
export default function SampleCampaignPage() {
  return <CampaignView bundle={SAMPLE_BUNDLE} net="testnet" apiBase={null} sample endsInMinutes={41} />;
}
