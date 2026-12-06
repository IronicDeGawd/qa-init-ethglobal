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
import { MONO_LABEL } from "./ui";
import { Mark } from "./logo";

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
        className={cx("sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:bg-ink focus:px-3 focus:py-2 focus:text-white", MONO_LABEL)}
      >
        Skip to content
      </a>
      <aside
        className={cx(
          // Below md the menu opens as a panel under the top bar; from md up it is the sticky sidebar.
          "fixed inset-x-0 top-14 bottom-0 z-30 flex-col overflow-y-auto border-line bg-bg",
          // The dividing line sits on the content column (below), which runs the full page height; a border here
          // would stop where the sticky sidebar ends.
          "md:sticky md:top-0 md:bottom-auto md:z-auto md:flex md:h-screen",
          "group-has-[[data-full-width]]/shell:hidden",
          open ? "flex" : "hidden",
        )}
      >
        <NetLink href="/" className="hidden h-14 items-center border-b border-line px-5 md:flex">
          <Brand />
        </NetLink>
        <nav aria-label="Main" className="flex flex-col gap-6 px-3 py-5">
          <Suspense fallback={<NavLinks pathname="" net={null} onNavigate={() => setOpen(false)} />}>
            <LiveNavLinks onNavigate={() => setOpen(false)} />
          </Suspense>
        </nav>
        <p className="mt-auto hidden border-t border-line px-5 py-5 text-[13px] leading-snug text-dim md:block">
          Verdicts and money moves are public on Hedera. Bug reports stay with the campaign&apos;s developer.
        </p>
      </aside>
      <div className="flex min-w-0 flex-col border-line md:border-l group-has-[[data-full-width]]/shell:block group-has-[[data-full-width]]/shell:border-l-0">
        <header className="flex h-14 items-center gap-3 border-b border-line px-4 group-has-[[data-full-width]]/shell:hidden md:px-7">
          <button
            type="button"
            className={cx("inline-flex min-h-10 items-center border border-line px-3 md:hidden", MONO_LABEL)}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Close menu" : "Menu"}
          </button>
          <NetLink href="/" className="md:hidden">
            <Brand />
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
  return NAV.map(({ group, items }, g) => (
    <div key={group} className="flex flex-col gap-px">
      <span className={cx("flex items-center gap-2 px-2.5 pb-2 text-dim", MONO_LABEL)}>
        <span aria-hidden className="text-faint">[0{g + 1}]</span>
        {group}
      </span>
      {items.map((item) => {
        const on = item.match(pathname);
        return (
          <Link
            key={item.href}
            href={net ? withNet(item.href, net) : item.href}
            onClick={onNavigate}
            aria-current={on ? "page" : undefined}
            className={cx(
              "flex items-center gap-2.5 border px-2.5 py-2 text-sm",
              on ? "border-line bg-raise font-medium text-text" : "border-transparent text-mute hover:text-text",
            )}
          >
            <i aria-hidden className={cx("block size-1.5", on ? "bg-violet" : "bg-line")} />
            {item.label}
          </Link>
        );
      })}
    </div>
  ));
}

/** The wordmark: the bracket-and-tick mark and the name. */
export function Brand({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-[15px] font-medium tracking-[-0.01em]", className)}>
      <Mark className="size-[1.35em] shrink-0" />
      qa-init
    </span>
  );
}
