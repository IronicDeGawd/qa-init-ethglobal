// Shared primitives for every qa-init screen. Server-component safe: no hooks, no client state.
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { hashscanUrl, type HashScanKind, type Net } from "@/lib/network";
import { RAIL_LABEL, txUrl, type Rail } from "@/lib/rail";
import { VERDICT_LABEL, VERDICT_TONE, type Tone, type Verdict } from "@/lib/reports";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

const TONE_TEXT: Record<Tone, string> = {
  ok: "text-ok",
  no: "text-no",
  wait: "text-wait",
  info: "text-info",
  mute: "text-mute",
};

/** The small technical layer: mono, uppercase, wide tracking. For labels, tabs, buttons and index marks only. */
export const MONO_CAPS = "font-mono font-medium uppercase tracking-[0.08em]";
export const MONO_LABEL = `${MONO_CAPS} text-[11px]`;

/** A bordered panel, framed like a product window. `title` and `aside` render a mono header strip. */
export function Card({ title, aside, children, className }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("overflow-hidden border border-line bg-panel", className)}>
      {title ? (
        <header className={cx("flex min-h-10 items-center justify-between gap-3 border-b border-line bg-raise px-4 py-2 text-mute", MONO_LABEL)}>
          <h2 className="flex items-center gap-2 text-text">
            <i aria-hidden className="block size-1.5 bg-violet" />
            {title}
          </h2>
          {aside ? <span className="text-right">{aside}</span> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** A number with a label above and an optional plain-language note below. */
export function Stat({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: Tone }) {
  return (
    <div className="flex flex-col gap-1.5 px-5 py-4 text-[13px] text-mute">
      <span className={MONO_LABEL}>{label}</span>
      <b className={cx("text-[28px] leading-tight font-medium tracking-[-0.02em] tabular-nums", tone ? TONE_TEXT[tone] : "text-text")}>{value}</b>
      {note ? <span>{note}</span> : null}
    </div>
  );
}

type ButtonLook = "primary" | "quiet" | "danger";
const BUTTON: Record<ButtonLook, string> = {
  // Near-black with a small square glyph, as on the landing page; turns blue on hover.
  primary: "bg-ink text-white before:block before:size-1.5 before:shrink-0 before:bg-current hover:bg-violet",
  quiet: "border border-line bg-panel text-text hover:border-text",
  danger: "border border-no/40 bg-panel text-no hover:border-no",
};
const BUTTON_BASE = cx(
  "inline-flex min-h-10 items-center justify-center gap-3 px-4 text-left disabled:cursor-not-allowed disabled:opacity-45",
  MONO_CAPS,
  "text-[12px]",
);

export function Button({ look = "primary", className, ...props }: ComponentProps<"button"> & { look?: ButtonLook }) {
  return <button type="button" className={cx(BUTTON_BASE, BUTTON[look], className)} {...props} />;
}

export function ButtonLink({ look = "primary", className, ...props }: ComponentProps<typeof Link> & { look?: ButtonLook }) {
  return <Link className={cx(BUTTON_BASE, BUTTON[look], className)} {...props} />;
}

/** IDs, hashes and amounts. */
export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  // Ids, hashes and amounts must survive a browser's page translation unchanged.
  return <span translate="no" className={cx("font-mono", className)}>{children}</span>;
}

/** USDC amount with two decimals; `sign` adds + or - and colours it by direction. */
export function Usdc({ amount, sign }: { amount: number; sign?: boolean }) {
  const text = `${sign && amount > 0 ? "+" : ""}${amount.toFixed(2)} USDC`;
  return <Mono className={sign ? (amount > 0 ? "text-ok" : amount < 0 ? "text-no" : "text-mute") : undefined}>{text}</Mono>;
}

/** The verdict in words. Colour is never the only signal: the label always says what it is. */
export function VerdictTag({ verdict, severity, label, tone }: { verdict: Verdict; severity?: string; label?: string; tone?: Tone }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap before:block before:size-1.5 before:bg-current",
        MONO_LABEL,
        TONE_TEXT[tone ?? VERDICT_TONE[verdict]],
      )}
    >
      {label ?? VERDICT_LABEL[verdict]}
      {severity ? `, ${severity}` : ""}
    </span>
  );
}

/** A link to a transaction, account, contract, topic or token on HashScan, on the given network. */
export function HashScanLink({ network, kind, id, children }: { network: Net; kind: HashScanKind; id: string; children?: ReactNode }) {
  return (
    <a
      className="text-violet underline decoration-violet/35 underline-offset-[3px] hover:decoration-violet"
      href={hashscanUrl(network, kind, id)}
      target="_blank"
      rel="noreferrer"
    >
      {children ?? id}
    </a>
  );
}

/** A link to a transaction on whichever explorer its rail uses: HashScan, or the Tachi Signet explorer. */
export function TxLink({ network, txId, rail, children }: { network: Net; txId: string; rail?: Rail; children?: ReactNode }) {
  return (
    <a
      className="text-violet underline decoration-violet/35 underline-offset-[3px] hover:decoration-violet"
      href={txUrl(network, txId, rail)}
      target="_blank"
      rel="noreferrer"
    >
      {children ?? txId}
    </a>
  );
}

/** Where a campaign's money lives, in words. Same look as the verdict tag. */
export function RailTag({ rail }: { rail: Rail }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 whitespace-nowrap before:block before:size-1.5 before:bg-current",
        MONO_LABEL,
        rail === "tachi" ? "text-info" : "text-mute",
      )}
    >
      {RAIL_LABEL[rail]}
    </span>
  );
}

/** Plain-language help placed where a newcomer would get stuck. */
export function Explain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="border border-line border-l-2 border-l-violet bg-raise px-4 py-3 text-sm text-mute">
      <b className="font-medium text-text">{title}</b> {children}
    </aside>
  );
}
