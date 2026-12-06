// Static sections of the landing page. Written for someone who has never heard of qa-init.
import type { ReactNode } from "react";
import { EscrowLink, NetLink, NetMeaning, NetworkSwitch } from "@/components/net";

export function LandingNav() {
  return (
    <>
      <nav aria-label="Main" className="flex min-h-16 flex-wrap items-center gap-x-6 gap-y-2 py-3 text-sm text-mute">
        <NetLink href="/" className="text-[15px] font-semibold text-text">
          qa-init
        </NetLink>
        <a href="#how" className="hidden hover:text-text md:inline">
          How it works
        </a>
        <a href="#pricing" className="hidden hover:text-text md:inline">
          Pricing
        </a>
        <NetLink href="/books" className="hidden hover:text-text sm:inline">
          Agent books
        </NetLink>
        <span className="flex-1" />
        <NetLink href="/test" className="hidden hover:text-text sm:inline">
          Test and earn
        </NetLink>
        <NetLink look="primary" href="/campaigns/new">
          Start a campaign
        </NetLink>
      </nav>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-y border-line py-2.5">
        <NetworkSwitch />
        <NetMeaning />
      </div>
    </>
  );
}

function EntryCard({ who, title, body, href, cta, look }: { who: string; title: string; body: string; href: string; cta: string; look: "primary" | "quiet" }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-5">
      <span className="text-[13px] text-violet">{who}</span>
      <b className="text-[17px] font-medium">{title}</b>
      <p className="flex-1 text-sm text-mute">{body}</p>
      <NetLink href={href} look={look} className="mt-2 self-start">
        {cta}
      </NetLink>
    </div>
  );
}

export function Hero() {
  return (
    <header className="grid gap-10 pt-12 pb-10 lg:grid-cols-[7fr_5fr] lg:items-center lg:pt-16">
      <div className="flex flex-col gap-5">
        <h1 className="text-[40px] leading-[1.04] font-medium tracking-[-0.035em] sm:text-[56px]">Bug reports that have already been checked.</h1>
        <p className="max-w-xl text-[17px] text-mute">
          qa-init finds real people to test your web app. When one of them reports a bug, an AI agent repeats their steps in
          its own browser. The tester is paid only if the agent sees the same bug, so you read verdicts, not guesses.
        </p>
        <p className="flex flex-wrap items-center gap-3 text-sm text-mute">
          <span>Add it to your app with one command:</span>
          <code className="rounded-lg border border-line px-3 py-1.5 font-mono text-text">npx qa-init</code>
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <EntryCard
          who="If you built an app"
          title="Get your app tested"
          body="Put a small USDC budget in escrow and choose what a bug is worth. You only pay for bugs the agent confirms."
          href="/campaigns/new"
          cta="Start a campaign"
          look="primary"
        />
        <EntryCard
          who="If you want to earn"
          title="Test apps for USDC"
          body="Find bugs and get paid when the agent confirms them, or just use apps normally and earn per genuine session."
          href="/test"
          cta="Test and earn"
          look="quiet"
        />
      </div>
    </header>
  );
}

export function SectionTitle({ id, kicker, children }: { id?: string; kicker: string; children: ReactNode }) {
  return (
    <div className="mb-7 flex max-w-2xl flex-col gap-2">
      <span id={id} className="scroll-mt-6 text-[13px] text-violet">
        {kicker}
      </span>
      <h2 className="text-[26px] leading-tight font-medium tracking-[-0.02em] sm:text-[28px]">{children}</h2>
    </div>
  );
}

const STEPS = [
  { who: "Developer", title: "Install and fund", body: "Run npx qa-init. It adds a private /tester page to your app. Put a USDC budget in the escrow and set what a session and each bug severity are worth." },
  { who: "Tester", title: "Use the app and report", body: "Testers stake a small refundable bond, open your /tester page and use the app. Only their session is recorded, never normal visitors. They report bugs from a floating button." },
  { who: "Agent", title: "Repeat the steps", body: "The agent reads the recording and does the same thing on your normal address, in its own browser. It looks for the bug the tester described." },
  { who: "Escrow", title: "Settle, in public", body: "Bug seen: the escrow pays the tester. Not seen: the tester loses 0.10 USDC of their bond. Unclear: you decide. Every verdict is posted publicly on Hedera." },
];

export function HowItWorks() {
  return (
    <section className="pt-20">
      <SectionTitle id="how" kicker="How it works">
        How a bug report becomes a payout, with no trust needed between strangers.
      </SectionTitle>
      <ol className="grid overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4 gap-px">
        {STEPS.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-2 bg-panel p-6">
            <span className="flex items-center gap-2.5 text-[13px] text-violet">
              <span className="grid size-6 place-items-center rounded-full border border-line font-mono text-xs text-mute">{i + 1}</span>
              {s.who}
            </span>
            <b className="text-[17px] font-medium">{s.title}</b>
            <p className="text-[15px] text-mute">{s.body}</p>
          </li>
        ))}
      </ol>
      <dl className="mt-5 grid gap-x-8 gap-y-3 text-sm text-mute sm:grid-cols-3">
        <div>
          <dt className="inline font-medium text-text">Escrow:</dt> <dd className="inline">a contract on Hedera that holds the budget and only releases it on a verdict.</dd>
        </div>
        <div>
          <dt className="inline font-medium text-text">Bond:</dt> <dd className="inline">0.50 USDC a tester puts down so false reports cost them something. Refundable.</dd>
        </div>
        <div>
          <dt className="inline font-medium text-text">Verdict:</dt> <dd className="inline">the agent&apos;s decision on a report after it has tried the steps itself.</dd>
        </div>
      </dl>
    </section>
  );
}

export function TwoWaysToEarn() {
  return (
    <section className="pt-20">
      <SectionTitle kicker="For testers">Two ways to earn, both paid in USDC on Hedera.</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-6">
          <b className="text-[17px] font-medium">Find bugs</b>
          <p className="text-[15px] text-mute">
            Use the app like a careful user and report what breaks. Each campaign pays by severity, for example 1, 2 or 3 USDC
            for a low, medium or high bug. A report the agent cannot reproduce costs 0.10 USDC of your bond.
          </p>
        </div>
        <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-6">
          <b className="text-[17px] font-medium">Just use apps</b>
          <p className="text-[15px] text-mute">
            No bug hunting needed. Use the app for real and a campaign with a session reward pays you for each genuine session,
            checked for real behaviour. For now a session still needs the 0.50 USDC bond, the same as bug testing.
          </p>
        </div>
      </div>
      <NetLink href="/test" look="quiet" className="mt-5">
        See open campaigns and register
      </NetLink>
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

export function PricingAndVerdicts() {
  return (
    <section className="grid gap-12 pt-20 lg:grid-cols-2">
      <div>
        <SectionTitle id="pricing" kicker="Pricing">
          You pay for checked work, not for reports.
        </SectionTitle>
        <table className="w-full border-collapse text-[15px]">
          <thead>
            <tr className="border-b border-line text-left text-[13px] text-mute">
              <th className="py-3 font-medium">Event</th>
              <th className="py-3 font-medium">Who pays</th>
              <th className="py-3 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {PRICES.map((p) => (
              <tr key={p.event} className="border-b border-line">
                <td className="py-3 pr-3">{p.event}</td>
                <td className="py-3 pr-3 text-mute">{p.who}</td>
                <td className="py-3 text-right font-mono whitespace-nowrap">{p.amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <SectionTitle kicker="Verdicts">Every report ends in one of four verdicts.</SectionTitle>
        <ul>
          {VERDICTS.map((v) => (
            <li key={v.label} className="grid gap-1 border-b border-line py-3 text-[15px] text-mute sm:grid-cols-[170px_1fr] sm:gap-4">
              <span className={`font-mono text-[13px] font-medium ${v.tone}`}>{v.label}</span>
              <span>{v.body}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="mt-20 flex flex-wrap justify-between gap-5 border-t border-line pt-7 pb-12 text-sm text-mute">
      <span>qa-init, built for ETHGlobal Agentic Markets</span>
      <span className="flex flex-wrap gap-5">
        <NetLink href="/books" className="text-violet underline-offset-2 hover:underline">
          Agent books
        </NetLink>
        <EscrowLink />
      </span>
    </footer>
  );
}
