// Static sections of the landing page. Written for someone who has never heard of qa-init.
import type { ReactNode } from "react";
import { EscrowLink, NetLink } from "@/components/net";
import { Brand } from "@/components/shell";
import { MONO_CAPS, MONO_LABEL } from "@/components/ui";
import { PixelArt, type PixelName } from "./pixel-art";

const SECTION_TOTAL = 5;
const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** The headline: one phrase in blue mono inside square brackets, with a block cursor. Then the pitch and two ways in. */
export function Hero() {
  return (
    <header id="top" className="grid scroll-mt-4 gap-10 pt-12 pb-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-14 lg:pt-16 lg:pb-14">
      <h1 className="text-[34px] leading-[1.06] font-medium tracking-[-0.04em] sm:text-[52px] xl:text-[62px]">
        Bug reports,
        <br />
        <span className="font-mono font-normal tracking-[-0.07em] text-violet">
          <span aria-hidden>[ </span>
          agent-checked
          <span aria-hidden className="ml-[0.06em] inline-block h-[0.8em] w-[0.5em] translate-y-[0.1em] animate-[qa-blink_1.1s_steps(1,end)_infinite] bg-violet" />
          <span aria-hidden> ]</span>
        </span>
        <br />
        before anyone is paid.
      </h1>
      <div className="flex flex-col gap-6">
        <p className="text-[16px] leading-relaxed text-mute">
          qa-init finds real people to test your web app. When one of them reports a bug, an AI agent repeats their steps in
          its own browser. The tester is paid only if the agent sees the same bug, so you read verdicts, not guesses.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <NetLink look="primary" href="/campaigns/new" className="min-h-11 justify-between">
            Start a campaign
          </NetLink>
          <NetLink
            href="/test"
            className={`flex min-h-11 items-center justify-between gap-3 border-b border-text px-1 text-[12px] hover:border-violet hover:text-violet ${MONO_CAPS}`}
          >
            <svg aria-hidden viewBox="0 0 8 10" className="h-2.5 w-2 fill-none stroke-current" strokeWidth="1.2">
              <path d="M1 1 L7 5 L1 9 Z" />
            </svg>
            Test apps for USDC
          </NetLink>
        </div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-mute">
          <span>Add it to your app with one command:</span>
          <code translate="no" className="border border-line bg-raise px-2.5 py-1 font-mono text-[13px] text-text">
            npx qa-init
          </code>
        </p>
      </div>
    </header>
  );
}

/** A dotted strip with the whole flow on one blue mono line. */
export function FlowStrip() {
  const steps = ["Tester reports", "Agent replays", "Escrow pays"];
  return (
    <div className="border-x border-b border-line bg-raise bg-[radial-gradient(#d3d6dd_1px,transparent_1px)] [background-size:12px_12px] px-5 py-14 sm:py-20">
      <p className="sr-only">In short: a tester reports a bug, the agent replays it, and the escrow pays.</p>
      {/* One line from sm up; on a phone the three steps stack, joined by downward arrows. */}
      <p aria-hidden className="flex flex-col items-center gap-2 font-mono text-[16px] tracking-[0.02em] text-violet uppercase sm:flex-row sm:justify-center sm:gap-4 sm:text-[18px] lg:text-[22px]">
        <span className="hidden text-mute sm:inline">··· &gt;</span>
        {steps.map((s, i) => (
          <span key={s} className="flex flex-col items-center gap-2 sm:flex-row sm:gap-4">
            {i > 0 ? (
              <>
                <span className="sm:hidden">↓</span>
                <span className="hidden sm:inline">→</span>
              </>
            ) : null}
            <span className="bg-raise px-1">{s}</span>
          </span>
        ))}
        <span className="hidden text-mute sm:inline">&lt; ···</span>
      </p>
    </div>
  );
}

/** `[01/05] → HOW IT WORKS` rule line, then a big heading between faint slashes, with an optional action on the right. */
export function SectionHead({ id, index, label, children, action }: { id?: string; index: number; label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-10 flex flex-col gap-6">
      <p id={id} className={`flex scroll-mt-6 items-center gap-3 text-dim ${MONO_LABEL}`}>
        <span>
          [{pad(index)}/{pad(SECTION_TOTAL)}]
        </span>
        <span aria-hidden className="h-px w-8 bg-line" />
        <span className="text-text">
          <span aria-hidden>→ </span>
          {label}
        </span>
        <span aria-hidden className="h-px flex-1 bg-line" />
      </p>
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <h2 className="max-w-[880px] text-[30px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[42px]">
          <span aria-hidden className="font-light text-faint">/ </span>
          {children}
          {/* No-break space: the closing slash never wraps onto a line of its own. */}
          <span aria-hidden className="font-light text-faint">{" /"}</span>
        </h2>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
    </div>
  );
}

const IndexMark = ({ n }: { n: number }) => (
  <span aria-hidden className="font-mono text-[12px] text-dim">
    <span className="text-faint">{"// "}</span>
    {pad(n, 3)}
  </span>
);

const STEPS: { who: string; title: string; body: string; art: PixelName }[] = [
  { who: "Developer", title: "Install and fund", art: "terminal", body: "Run npx qa-init. It adds a private /tester page to your app. Put a USDC budget in the escrow and set what a session and each bug severity are worth." },
  { who: "Tester", title: "Use the app and report", art: "bug", body: "Testers stake a small refundable bond, open your /tester page and use the app. Only their session is recorded, never normal visitors. They report bugs from a floating button." },
  { who: "Agent", title: "Repeat the steps", art: "replay", body: "The agent reads the recording and does the same thing on your normal address, in its own browser. It looks for the bug the tester described." },
  { who: "Escrow", title: "Settle, in public", art: "lock", body: "Bug seen: the escrow pays the tester. Not seen: the tester loses 0.10 USDC of their bond. Unclear: you decide. Every verdict is posted publicly on Hedera." },
];

const TERMS = [
  { term: "Escrow", body: "a contract on Hedera that holds the budget and only releases it on a verdict." },
  { term: "Bond", body: "0.50 USDC a tester puts down so false reports cost them something. Refundable." },
  { term: "Verdict", body: "the agent's decision on a report after it has tried the steps itself." },
];

/** Bordered cells that share their borders, like a spec sheet. */
const CELLS = "grid gap-px border border-line bg-line";

export function HowItWorks() {
  return (
    <section className="pt-24">
      <SectionHead id="how" index={1} label="How it works">
        How a bug report becomes a payout, with no trust needed between strangers.
      </SectionHead>
      <ol className={`${CELLS} sm:grid-cols-2 lg:grid-cols-4`}>
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-3 bg-panel p-6">
            <div className="mb-6 flex items-start justify-between">
              <PixelArt name={s.art} />
              <IndexMark n={i + 1} />
            </div>
            <span className={`text-violet ${MONO_LABEL}`}>{s.who}</span>
            <h3 className="text-[19px] leading-snug font-medium tracking-[-0.01em]">{s.title}</h3>
            <p className="text-[15px] text-mute">{s.body}</p>
          </li>
        ))}
      </ol>
      <dl className={`${CELLS} mt-px border-t-0 sm:grid-cols-3`}>
        {TERMS.map((t) => (
          <div key={t.term} className="flex flex-col gap-1.5 bg-raise px-6 py-4 text-sm text-mute">
            <dt className={`text-text ${MONO_LABEL}`}>{t.term}</dt>
            <dd>{t.body}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function SeeAVerdict({ children }: { children: ReactNode }) {
  return (
    <section className="pt-24">
      <SectionHead index={2} label="See a verdict">
        Read what the tester did beside what the agent saw.
      </SectionHead>
      {children}
    </section>
  );
}

export function TwoWaysToEarn() {
  const ways = [
    {
      title: "Find bugs",
      art: "bug" as const,
      body: "Use the app like a careful user and report what breaks. Each campaign pays by severity, for example 1, 2 or 3 USDC for a low, medium or high bug. A report the agent cannot reproduce costs 0.10 USDC of your bond.",
    },
    {
      title: "Just use apps",
      art: "cursor" as const,
      body: "No bug hunting needed. Use the app for real and a campaign with a session reward pays you for each genuine session, checked for real behaviour. For now a session still needs the 0.50 USDC bond, the same as bug testing.",
    },
  ];
  return (
    <section className="pt-24">
      <SectionHead
        index={3}
        label="For testers"
        action={
          <NetLink href="/test" look="primary">
            See open campaigns and register
          </NetLink>
        }
      >
        Two ways to earn, both paid in USDC on Hedera.
      </SectionHead>
      <div className={`${CELLS} md:grid-cols-2`}>
        {ways.map((w, i) => (
          <div key={w.title} className="grid gap-6 bg-panel p-6 sm:grid-cols-[auto_1fr] sm:p-8">
            <PixelArt name={w.art} />
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-[19px] font-medium tracking-[-0.01em]">{w.title}</h3>
                <IndexMark n={i + 1} />
              </div>
              <p className="text-[15px] text-mute">{w.body}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const PRICES = [
  { event: "Report checked, any verdict", who: "Developer budget", amount: "0.05 USDC" },
  { event: "Bug or session paid to a tester", who: "Developer budget", amount: "payout + 10%" },
  { event: "Tester bond, refundable", who: "Tester", amount: "0.50 USDC" },
  { event: "Report not reproduced", who: "Tester bond", amount: "0.10 USDC" },
  { event: "Agent fails to check a report", who: "Nobody", amount: "0" },
];

const VERDICTS = [
  { label: "Reproduced", tone: "text-ok", body: "The agent saw the bug. The tester is paid by severity." },
  { label: "Not reproduced", tone: "text-no", body: "The steps ran fine and the bug did not appear. 0.10 USDC of the bond is kept." },
  { label: "Needs your decision", tone: "text-wait", body: "The agent could not tell. Nothing moves until the developer pays or rejects it." },
  { label: "Duplicate", tone: "text-mute", body: "A real bug, but another report was already paid for it. Nothing moves." },
];

/** A hairline frame with a mono header strip, like a window of the product. */
export function Window({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col border border-line bg-panel ${className ?? ""}`}>
      <div className={`flex min-h-10 items-center justify-between gap-3 border-b border-line bg-raise px-4 py-2 text-mute ${MONO_LABEL}`}>
        <span className="flex items-center gap-2 text-text">
          <i aria-hidden className="block size-1.5 bg-violet" />
          {title}
        </span>
        {aside ? <span className="hidden text-right sm:inline">{aside}</span> : null}
      </div>
      {children}
    </div>
  );
}

export function PricingAndVerdicts() {
  return (
    <section className="pt-24">
      <SectionHead id="pricing" index={4} label="Pricing and verdicts">
        You pay for checked work, not for reports.
      </SectionHead>
      <div className="grid gap-6 lg:grid-cols-2">
        <Window title="Pricing" aside="in USDC on Hedera">
          <table className="w-full border-collapse text-[15px]">
            <thead>
              <tr className={`border-b border-line text-left text-dim ${MONO_LABEL}`}>
                <th scope="col" className="px-3 py-3 sm:px-4 font-medium">Event</th>
                <th scope="col" className="px-3 py-3 sm:px-4 font-medium">Who pays</th>
                <th scope="col" className="px-3 py-3 sm:px-4 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {PRICES.map((p) => (
                <tr key={p.event} className="border-b border-line last:border-b-0">
                  <td className="px-3 py-3 sm:px-4">{p.event}</td>
                  <td className="px-3 py-3 sm:px-4 text-mute">{p.who}</td>
                  <td translate="no" className="px-3 py-3 sm:px-4 text-right font-mono text-[14px] whitespace-nowrap">
                    {p.amount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Window>
        <Window title="Verdicts" aside="every report ends in one of four">
          <ul>
            {VERDICTS.map((v) => (
              <li key={v.label} className="grid gap-1 border-b border-line px-4 py-3 text-[15px] text-mute last:border-b-0 sm:grid-cols-[180px_1fr] sm:gap-4">
                <span className={`flex items-center gap-2 pt-0.5 ${MONO_LABEL} ${v.tone}`}>
                  <i aria-hidden className="block size-1.5 bg-current" />
                  {v.label}
                </span>
                <span>{v.body}</span>
              </li>
            ))}
          </ul>
        </Window>
      </div>
    </section>
  );
}

function EntryCard({ n, who, title, body, href, cta, look, art }: { n: number; who: string; title: string; body: string; href: string; cta: string; look: "primary" | "quiet"; art: PixelName }) {
  return (
    <div className="flex flex-col gap-3 bg-panel p-6 sm:p-8">
      <div className="mb-4 flex items-start justify-between">
        <PixelArt name={art} />
        <IndexMark n={n} />
      </div>
      <span className={`text-violet ${MONO_LABEL}`}>{who}</span>
      <h3 className="text-[24px] leading-tight font-medium tracking-[-0.02em]">{title}</h3>
      <p className="flex-1 text-[15px] text-mute">{body}</p>
      <NetLink href={href} look={look} className="mt-3 self-start">
        {cta}
      </NetLink>
    </div>
  );
}

export function GetStarted() {
  return (
    <section className="pt-24">
      <SectionHead index={5} label="Get started">
        Pick the side you are on.
      </SectionHead>
      <div className={`${CELLS} md:grid-cols-2`}>
        <EntryCard
          n={1}
          art="terminal"
          who="If you built an app"
          title="Get your app tested"
          body="Put a small USDC budget in escrow and choose what a bug is worth. You only pay for bugs the agent confirms."
          href="/campaigns/new"
          cta="Start a campaign"
          look="primary"
        />
        <EntryCard
          n={2}
          art="coins"
          who="If you want to earn"
          title="Test apps for USDC"
          body="Find bugs and get paid when the agent confirms them, or just use apps normally and earn per genuine session."
          href="/test"
          cta="Test and earn"
          look="quiet"
        />
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="mt-24 flex flex-col gap-6 border-t border-line pt-8 pb-12 text-sm text-mute md:flex-row md:items-start md:justify-between">
      <div className="flex flex-col gap-2">
        <Brand />
        <span>Built for ETHGlobal Agentic Markets.</span>
      </div>
      <span className="flex flex-col gap-2 md:items-end">
        <NetLink href="/books" className="text-violet underline decoration-violet/35 underline-offset-[3px] hover:decoration-violet">
          Agent books
        </NetLink>
        <EscrowLink />
      </span>
    </footer>
  );
}
