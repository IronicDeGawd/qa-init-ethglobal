"use client";
// The app frame: navigation grouped by who you are, and the testnet / mainnet switch (kept in the URL as ?net=).
// A route that wants the whole width (the landing page) wraps its content in <FullWidth>; the sidebar and top bar
// then hide themselves with CSS, so nothing flashes and the route stays a server component.
import { Suspense, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { NETS, parseNet, withNet, type Net } from "@/lib/developer-api";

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
      <aside
        className={cx(
          // Below md the menu opens as a panel under the top bar; from md up it is the sticky sidebar.
          "fixed inset-x-0 top-14 bottom-0 z-30 flex-col overflow-y-auto border-line bg-bg",
          "md:sticky md:top-0 md:bottom-auto md:z-auto md:flex md:h-screen md:border-r md:bg-transparent",
          "group-has-[[data-full-width]]/shell:hidden",
          open ? "flex" : "hidden",
        )}
      >
        <Link href="/" className="hidden px-5 pt-5 pb-4 font-semibold md:block">
          qa-init
        </Link>
        <nav aria-label="Main" className="flex flex-col gap-5 px-3 py-4 md:py-2">
          <Suspense fallback={<NavLinks pathname="" net="testnet" onNavigate={() => setOpen(false)} />}>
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
          <Link href="/" className="font-semibold md:hidden">
            qa-init
          </Link>
          <span className="flex-1" />
          <Suspense fallback={<NetworkSwitchView net="testnet" onPick={() => {}} disabled />}>
            <NetworkSwitch />
          </Suspense>
        </header>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

function LiveNavLinks({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  const net = parseNet(useSearchParams().get("net"));
  return <NavLinks pathname={pathname} net={net} onNavigate={onNavigate} />;
}

function NavLinks({ pathname, net, onNavigate }: { pathname: string; net: Net; onNavigate: () => void }) {
  return NAV.map(({ group, items }) => (
    <div key={group} className="flex flex-col gap-0.5">
      <span className="px-2.5 pb-1 text-xs font-medium text-dim">{group}</span>
      {items.map((item) => {
        const on = item.match(pathname);
        return (
          <Link
            key={item.href}
            href={withNet(item.href, net)}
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

function NetworkSwitch() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const net = parseNet(params.get("net"));
  const pick = (next: Net) => {
    if (next === net) return;
    router.push(withNet(`${pathname}?${params.toString()}`, next));
  };
  return <NetworkSwitchView net={net} onPick={pick} />;
}

const NET_HINT: Record<Net, string> = {
  testnet: "Testnet: free test money, for trying things out",
  mainnet: "Mainnet: real USDC",
};

function NetworkSwitchView({ net, onPick, disabled }: { net: Net; onPick: (n: Net) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Network" className="flex items-center gap-2">
      <span className="hidden text-[13px] text-dim sm:inline">{NET_HINT[net]}</span>
      <div className="flex rounded-full border border-line p-0.5">
        {NETS.map((n) => (
          <button
            key={n}
            type="button"
            disabled={disabled}
            aria-pressed={n === net}
            title={NET_HINT[n]}
            onClick={() => onPick(n)}
            className={cx(
              "inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 font-mono text-xs font-medium",
              n === net ? "bg-raise text-text" : "text-mute hover:text-text",
            )}
          >
            {n === net ? <i aria-hidden className={cx("block size-1.5 rounded-full", n === "mainnet" ? "bg-wait" : "bg-ok")} /> : null}
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}
