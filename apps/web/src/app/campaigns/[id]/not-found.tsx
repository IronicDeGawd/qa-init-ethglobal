"use client";
// Shown when the campaign page calls notFound(): no campaign with this id on the chosen network. Not-found files get
// no props, so the id and network come from the URL.
import { Suspense } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ButtonLink } from "@/components/ui";
import { Problem } from "@/components/campaign/page-states";
import { otherNet, parseNet, withNet } from "@/lib/network";

export default function CampaignNotFound() {
  return (
    <Suspense fallback={null}>
      <Missing />
    </Suspense>
  );
}

function Missing() {
  const params = useParams<{ id: string }>();
  const net = parseNet(useSearchParams().get("net") ?? undefined);
  const other = otherNet(net);
  const id = typeof params?.id === "string" ? params.id : "";
  return (
    <Problem
      title={`There is no campaign with this id on ${net}.`}
      net={net}
      action={id ? <ButtonLink href={withNet(`/campaigns/${encodeURIComponent(id)}`, other)}>Look on {other}</ButtonLink> : null}
    >
      Campaigns live on one network. If you created it on {other}, switch the network at the top. Want to see what a campaign page looks
      like? Open the{" "}
      <Link className="text-violet underline-offset-2 hover:underline" href={withNet("/campaigns/sample", net)}>
        sample campaign
      </Link>
      .
    </Problem>
  );
}
