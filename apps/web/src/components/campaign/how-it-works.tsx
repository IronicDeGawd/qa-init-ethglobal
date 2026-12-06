// A short explainer for a developer who has never seen qa-init or crypto: three steps, every term defined once.
import type { AgentInfo } from "@/lib/developer-api";

export function HowItWorks({
  fees,
  open,
  onToggle,
}: {
  fees: AgentInfo["fees"];
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const steps = [
    {
      title: "Testers use your app",
      body: (
        <>
          They open it through a private <code className="font-mono text-[13px]">/tester</code> link that the qa-init package adds. Only those
          visits are recorded; normal visitors are never tracked. Before testing, each tester puts down a <b className="font-medium text-text">bond</b>
          : a {fees.bondUsdc.toFixed(2)} USDC deposit that makes fake reports cost them. USDC is a digital dollar: 1 USDC is worth about 1 US
          dollar.
        </>
      ),
    },
    {
      title: "The agent checks every bug report",
      body: (
        <>
          An AI agent repeats the tester&apos;s steps in its own browser, on your normal URL, and gives a <b className="font-medium text-text">verdict</b>
          : <i className="not-italic text-ok">Reproduced</i> (it saw the bug too), <i className="not-italic text-no">Not reproduced</i> (the app
          worked), <i className="not-italic text-wait">Needs your decision</i> (it could not tell), or Duplicate (someone was already paid for
          it).
        </>
      ),
    },
    {
      title: "Money moves only after proof",
      body: (
        <>
          Your budget sits in an <b className="font-medium text-text">escrow</b>: a program on the Hedera network that holds the money and only
          lets the agent pay for verified work. A reproduced bug pays the tester; a report that is not reproduced costs the tester{" "}
          {fees.slashUsdc.toFixed(2)} USDC of their bond (a <b className="font-medium text-text">slash</b>). The agent earns{" "}
          {fees.reportFeeUsdc.toFixed(2)} USDC per checked report, whatever the verdict, and {Math.round(fees.payoutFeeRate * 100)}% on top of each payment. When the
          campaign ends, what is left goes back to you by itself. Every verdict is written to a public log anyone can check on HashScan.
        </>
      ),
    },
  ];
  return (
    <details
      id="how-it-works"
      open={open}
      onToggle={(e) => onToggle(e.currentTarget.open)}
      className="group rounded-xl border border-line bg-panel"
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium sm:px-5">
        How this works, in three steps
        <span className="text-[13px] font-normal text-violet">{open ? "Hide" : "Show"}</span>
      </summary>
      <ol className="grid gap-4 border-t border-line px-4 py-4 sm:px-5 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2 font-medium">
              <span className="grid size-6 place-items-center rounded-full border border-line font-mono text-xs text-mute">{i + 1}</span>
              {s.title}
            </span>
            <p className="text-sm text-mute">{s.body}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}
