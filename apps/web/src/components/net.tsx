"use client";
// The testnet / mainnet choice in the browser: read it from the URL, remember it, carry it on links, and switch it.
// The rules themselves (default, precedence, href building) live in @/lib/network.
//
// Everything here reads `useSearchParams`, so each exported piece brings its own <Suspense> with a same-size
// fallback: a statically prerendered page keeps its HTML and only these small parts fill in after hydration.
import { Suspense, useEffect, useOptimistic, useRef, useTransition, type ComponentProps, type KeyboardEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ButtonLink, HashScanLink, MONO_LABEL } from "@/components/ui";
import { defaultNet, NET_INFO, NETS, netCookie, parseNet, withNet, type Net } from "@/lib/network";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

/** The network this page shows. The proxy always puts `?net=` on the URL, so the default only covers odd cases. */
export function useNet(): Net {
  return parseNet(useSearchParams().get("net"));
}

const remember = (net: Net) => {
  document.cookie = netCookie(net, window.location.protocol === "https:");
};

function RememberLive() {
  const net = useNet();
  useEffect(() => remember(net), [net]);
  return null;
}

/** Writes the network of the page being looked at into the cookie, so pages opened without `?net=` keep it. */
export function NetMemory() {
  return (
    <Suspense fallback={null}>
      <RememberLive />
    </Suspense>
  );
}

type LinkProps = Omit<ComponentProps<typeof Link>, "href"> & { href: string; look?: "primary" | "quiet" | "danger" };

function AnyLink({ look, ...props }: LinkProps) {
  return look ? <ButtonLink look={look} {...props} /> : <Link {...props} />;
}

function NetLinkLive({ href, ...props }: LinkProps) {
  return <AnyLink href={withNet(href, useNet())} {...props} />;
}

/**
 * An in-app link that keeps the current network. Before hydration it points at the bare path, which the proxy
 * sends to the remembered network, so it works either way. Pass `look` to render it as a button.
 */
export function NetLink(props: LinkProps) {
  return (
    <Suspense fallback={<AnyLink {...props} />}>
      <NetLinkLive {...props} />
    </Suspense>
  );
}

// ---------------------------------------------------------------- the switch

function SwitchView({ net, onPick, disabled }: { net: Net | null; onPick: (n: Net) => void; disabled?: boolean }) {
  const refs = useRef<Partial<Record<Net, HTMLButtonElement | null>>>({});
  // Arrow keys move between the two options and pick, as in any radio group; Home / End jump to either end.
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const to = step ? NETS[(at + step + NETS.length) % NETS.length] : e.key === "Home" ? NETS[0] : e.key === "End" ? NETS[NETS.length - 1] : null;
    if (!to) return;
    e.preventDefault();
    refs.current[to]?.focus();
    onPick(to);
  };
  return (
    <div role="radiogroup" aria-label="Network" className="flex shrink-0 border border-line bg-panel">
      {NETS.map((n, i) => {
        const on = n === net;
        return (
          <button
            key={n}
            ref={(el) => {
              refs.current[n] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on || (net === null && i === 0) ? 0 : -1}
            disabled={disabled}
            title={NET_INFO[n].meaning}
            onClick={() => onPick(n)}
            onKeyDown={(e) => onKey(e, i)}
            className={cx(
              "inline-flex min-h-8 items-center gap-2 px-3",
              MONO_LABEL,
              // Mainnet is filled in the caution colour, testnet in the action blue: the label always says which.
              on ? cx("text-white", n === "mainnet" ? "bg-wait" : "bg-violet") : "text-mute hover:bg-raise hover:text-text",
            )}
          >
            <i aria-hidden className={cx("block size-1.5", on ? "bg-white" : "bg-line")} />
            {n}
          </button>
        );
      })}
    </div>
  );
}

function SwitchLive() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const net = parseNet(params.get("net"));
  const [shown, setShown] = useOptimistic(net);
  const [, startTransition] = useTransition();
  const pick = (next: Net) => {
    if (next === shown) return;
    remember(next);
    // Same page, same query and #fragment, other network.
    const href = withNet(`${pathname}?${params.toString()}${window.location.hash}`, next);
    startTransition(() => {
      setShown(next);
      router.push(href, { scroll: false });
    });
  };
  return <SwitchView net={shown} onPick={pick} />;
}

/** Two-option segmented control (a radio group) that swaps the network and keeps the visitor on the same page. */
export function NetworkSwitch() {
  return (
    <Suspense fallback={<SwitchView net={null} onPick={() => {}} disabled />}>
      <SwitchLive />
    </Suspense>
  );
}

function MeaningView({ net, className }: { net: Net | null; className?: string }) {
  return (
    <span className={cx("text-[13px]", net === "mainnet" ? "text-wait" : "text-mute", className)} aria-live="polite">
      {net ? NET_INFO[net].meaning : " "}
    </span>
  );
}

function MeaningLive({ className }: { className?: string }) {
  return <MeaningView net={useNet()} className={className} />;
}

/** What the current choice means, in plain words. Mainnet reads in the caution colour. */
export function NetMeaning({ className }: { className?: string }) {
  return (
    <Suspense fallback={<MeaningView net={null} className={className} />}>
      <MeaningLive className={className} />
    </Suspense>
  );
}

function EscrowLinkView({ net }: { net: Net }) {
  return (
    <HashScanLink network={net} kind="contract" id={NET_INFO[net].escrow}>
      {NET_INFO[net].label} escrow {NET_INFO[net].escrow} on HashScan
    </HashScanLink>
  );
}

function EscrowLinkLive() {
  return <EscrowLinkView net={useNet()} />;
}

/** The escrow contract of the current network on HashScan. */
export function EscrowLink() {
  return (
    <Suspense fallback={<EscrowLinkView net={defaultNet()} />}>
      <EscrowLinkLive />
    </Suspense>
  );
}
