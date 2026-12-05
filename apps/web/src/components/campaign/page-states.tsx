// Loading and failure states shared by the campaign routes. Each says what will appear and what to do next.
import type { ReactNode } from "react";
import { ButtonLink } from "@/components/ui";
import { withNet, type Net } from "@/lib/developer-api";

export function PageFrame({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-4 py-6 md:px-7 md:py-8">{children}</div>;
}

export function Loading({ what }: { what: string }) {
  return (
    <PageFrame>
      <p className="text-2xl font-medium tracking-tight text-mute" role="status">
        Loading {what} from the qa-init API.
      </p>
      <div className="h-40 animate-pulse rounded-xl border border-line bg-panel" aria-hidden />
      <div className="h-64 animate-pulse rounded-xl border border-line bg-panel" aria-hidden />
    </PageFrame>
  );
}

export function Problem({ title, children, net, action }: { title: string; children: ReactNode; net: Net; action?: ReactNode }) {
  return (
    <PageFrame>
      <h1 className="text-2xl font-medium tracking-tight">{title}</h1>
      <p className="max-w-2xl text-mute">{children}</p>
      <div className="flex flex-wrap gap-3">
        {action}
        <ButtonLink look="quiet" href={withNet("/campaigns", net)}>
          Back to campaigns
        </ButtonLink>
      </div>
    </PageFrame>
  );
}
