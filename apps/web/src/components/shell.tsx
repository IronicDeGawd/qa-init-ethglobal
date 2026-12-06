"use client";
// The app frame: navigation grouped by who you are, and the testnet / mainnet switch (kept in the URL as ?net=,
// remembered in a cookie; see components/net.tsx and src/proxy.ts).
// A route that wants the whole width (the landing page) wraps its content in <FullWidth>; the sidebar and top bar
// then hide themselves with CSS, so nothing flashes and the route stays a server component.
import { Suspense, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { parseNet, withNet, type Net } from "@/lib/network";
import { NetLink, NetMeaning, NetMemory, NetworkSwitch } from "./net";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

type NavItem = { href: string; label: string; match: (path: string) => boolean };
const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "For developers",
    items: [
      { href: "/campaigns", label: "Campaigns", match: (p) => p === "/campaigns" || (p.startsWith("/campaigns/") && p !== "/campaigns/new") },
      { href: "/campaigns/new", label: "New campaign", match: (p) => p === "/campaigns/new" },
    ],
  },
  { group: "For testers", items: [{ href: "/test", label: "Test and earn", match: (p) => p.startsWith("/test") }] },
  { group: "Public", items: [{ href: "/books", label: "Agent books", match: (p) => p.startsWith("/books") }] },
];

/** Wrap a route's content in this to render it without the sidebar and top bar. */
export function FullWidth({ children }: { children: ReactNode }) {
  return <div data-full-width>{children}</div>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="group/shell grid min-h-screen md:grid-cols-[232px_minmax(0,1fr)] has-[[data-full-width]]:block">
      <NetMemory />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-panel focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      <aside
        className={cx(
          // Below md the menu opens as a panel under the top bar; from md up it is the sticky sidebar.
          "fixed inset-x-0 top-14 bottom-0 z-30 flex-col overflow-y-auto border-line bg-bg",
          "md:sticky md:top-0 md:bottom-auto md:z-auto md:flex md:h-screen md:border-r md:bg-transparent",
          "group-has-[[data-full-width]]/shell:hidden",
          open ? "flex" : "hidden",
        )}
      >
        <NetLink href="/" className="hidden px-5 pt-5 pb-4 font-semibold md:block">
          qa-init
        </NetLink>
        <nav aria-label="Main" className="flex flex-col gap-5 px-3 py-4 md:py-2">
          <Suspense fallback={<NavLinks pathname="" net={null} onNavigate={() => setOpen(false)} />}>
            <LiveNavLinks onNavigate={() => setOpen(false)} />
          </Suspense>
        </nav>
        <p className="mt-auto hidden px-5 py-5 text-[13px] leading-snug text-dim md:block">
          Verdicts and money moves are public on Hedera. Bug reports stay with the campaign&apos;s developer.
        </p>
      </aside>
      <div className="flex min-w-0 flex-col group-has-[[data-full-width]]/shell:block">
        <header className="flex h-14 items-center gap-3 border-b border-line px-4 group-has-[[data-full-width]]/shell:hidden md:px-7">
          <button
            type="button"
            className="inline-flex min-h-10 items-center rounded-lg border border-line px-3 text-sm md:hidden"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Close menu" : "Menu"}
          </button>
          <NetLink href="/" className="font-semibold md:hidden">
            qa-init
          </NetLink>
          <span className="flex-1" />
          <NetMeaning className="hidden text-right lg:inline" />
          <NetworkSwitch />
        </header>
        {/* Below lg the top bar has no room for the meaning, so it gets its own line: never hidden. */}
        <div className="border-b border-line px-4 py-2 group-has-[[data-full-width]]/shell:hidden md:px-7 lg:hidden">
          <NetMeaning />
        </div>
        <main id="main" className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

function LiveNavLinks({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  const net = parseNet(useSearchParams().get("net"));
  return <NavLinks pathname={pathname} net={net} onNavigate={onNavigate} />;
}

// `net` is null before hydration on prerendered pages; the bare paths then go through the proxy, which adds the
// remembered network.
function NavLinks({ pathname, net, onNavigate }: { pathname: string; net: Net | null; onNavigate: () => void }) {
  return NAV.map(({ group, items }) => (
    <div key={group} className="flex flex-col gap-0.5">
      <span className="px-2.5 pb-1 text-xs font-medium text-dim">{group}</span>
      {items.map((item) => {
        const on = item.match(pathname);
        return (
          <Link
            key={item.href}
            href={net ? withNet(item.href, net) : item.href}
            onClick={onNavigate}
            aria-current={on ? "page" : undefined}
            className={cx("rounded-lg px-2.5 py-2 text-sm", on ? "bg-raise text-text" : "text-mute hover:text-text")}
          >
            {item.label}
          </Link>
        );
      })}
    </div>
  ));
}
