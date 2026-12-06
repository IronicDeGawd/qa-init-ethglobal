// Shared primitives for every qa-init screen. Server-component safe: no hooks, no client state.
import type { ComponentProps, ReactNode } from "react";
import Link from "next/link";
import { hashscanUrl, type HashScanKind, type Net } from "@/lib/network";
import { VERDICT_LABEL, VERDICT_TONE, type Tone, type Verdict } from "@/lib/reports";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

const TONE_TEXT: Record<Tone, string> = {
  ok: "text-ok",
  no: "text-no",
  wait: "text-wait",
  info: "text-info",
  mute: "text-mute",
};

/** A bordered panel. `title` and `aside` render a quiet header row. */
export function Card({ title, aside, children, className }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx("overflow-hidden rounded-xl border border-line bg-panel", className)}>
      {title ? (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 text-[13px] font-medium text-mute">
          <h2>{title}</h2>
          {aside ? <span className="font-normal">{aside}</span> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}

/** A number with a label above and an optional plain-language note below. */
export function Stat({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: Tone }) {
  return (
    <div className="flex flex-col gap-1 px-5 py-4 text-[13px] text-mute">
      <span>{label}</span>
      <b className={cx("font-mono text-2xl font-medium tracking-tight", tone ? TONE_TEXT[tone] : "text-text")}>{value}</b>
      {note ? <span>{note}</span> : null}
    </div>
  );
}

type ButtonLook = "primary" | "quiet" | "danger";
const BUTTON: Record<ButtonLook, string> = {
  primary: "bg-violet text-[#111118]",
  quiet: "border border-line text-text",
  danger: "border border-[#5a3030] text-no",
};
const BUTTON_BASE = "inline-flex min-h-10 items-center justify-center rounded-lg px-3.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45";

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
    <span className={cx("whitespace-nowrap font-mono text-xs font-medium", TONE_TEXT[tone ?? VERDICT_TONE[verdict]])}>
      {label ?? VERDICT_LABEL[verdict]}
      {severity ? `, ${severity}` : ""}
    </span>
  );
}

/** A link to a transaction, account, contract, topic or token on HashScan, on the given network. */
export function HashScanLink({ network, kind, id, children }: { network: Net; kind: HashScanKind; id: string; children?: ReactNode }) {
  return (
    <a className="text-violet underline-offset-2 hover:underline" href={hashscanUrl(network, kind, id)} target="_blank" rel="noreferrer">
      {children ?? id}
    </a>
  );
}

/** Plain-language help placed where a newcomer would get stuck. */
export function Explain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="rounded-xl border border-line bg-raise px-4 py-3 text-sm text-mute">
      <b className="font-medium text-text">{title}</b> {children}
    </aside>
  );
}
