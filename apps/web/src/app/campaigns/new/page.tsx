import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { NewCampaignForm } from "@/components/campaign/new-campaign-form";
import { Loading, PageFrame } from "@/components/campaign/page-states";
import { apiGet, type AgentInfo } from "@/lib/developer-api";
import { parseNet, withNet } from "@/lib/network";

export const metadata: Metadata = { title: "New campaign" };

export default function NewCampaignPage({ searchParams }: PageProps<"/campaigns/new">) {
  return (
    <Suspense fallback={<Loading what="the escrow details" />}>
      <NewCampaign searchParams={searchParams} />
    </Suspense>
  );
}

async function NewCampaign({ searchParams }: Pick<PageProps<"/campaigns/new">, "searchParams">) {
  const net = parseNet((await searchParams).net);
  // The escrow and token addresses come from the API, so the form always funds the contract the agent watches.
  const agent = await apiGet<AgentInfo>(net, "/api/agent").catch(() => null);
  return (
    <PageFrame>
      <div className="mx-auto flex w-full max-w-[860px] flex-col gap-6">
        <header className="flex flex-col gap-3">
          <nav aria-label="Breadcrumb" className="text-[13px] text-mute">
            <Link href={withNet("/campaigns", net)} className="hover:text-text">
              Campaigns
            </Link>{" "}
            / <span className="text-text">New campaign</span>
          </nav>
          <h1 className="text-2xl font-medium leading-snug tracking-tight text-balance">
            Set up a campaign: say where your app is, what a bug is worth to you, and put a budget aside on {net}.
          </h1>
          <p className="text-sm text-mute">
            Takes about five minutes. You need your app online with the qa-init package installed, and a browser wallet. Testers are paid from
            the budget only for bugs the agent sees itself, and what is left comes back to you when the campaign ends.
          </p>
        </header>
        <NewCampaignForm net={net} agent={agent} />
      </div>
    </PageFrame>
  );
}
