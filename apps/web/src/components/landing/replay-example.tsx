"use client";
// The hero: what a tester did beside what the agent saw doing the same, for two example reports.
import { useState } from "react";
import { MONO_LABEL, VerdictTag } from "@/components/ui";
import { VERDICT_LABEL, type Verdict } from "@/lib/reports";

type Example = {
  title: string;
  verdict: Verdict;
  severity?: string;
  money: string;
  moneyTone: "ok" | "no";
  tester: string[];
  agent: string[];
  outcome: string;
};

const EXAMPLES: Example[] = [
  {
    title: "Checkout breaks with a coupon and 3 items",
    verdict: "REPRODUCED",
    severity: "high",
    money: "1.50 USDC paid",
    moneyTone: "ok",
    tester: ["Opened the shop", "Added three items to the cart", "Typed the coupon WELCOME5", "Clicked Checkout", "Reported: no total, checkout stuck"],
    agent: [
      "Opened the shop on its normal address",
      "Added three items to the cart",
      "Typed the coupon WELCOME5",
      "Clicked Checkout",
      "No total. The page logged an error: cannot read 'rate' of undefined",
    ],
    outcome: "The agent saw the same bug, so the escrow paid the tester 1.50 USDC for a high-severity bug.",
  },
  {
    title: "Cart does not update after adding items",
    verdict: "NOT_REPRODUCED",
    money: "bond -0.10 USDC",
    moneyTone: "no",
    tester: ["Opened the shop", "Added two items to the cart", "Reported: the cart still shows 0 items"],
    agent: ["Opened the shop on its normal address", "Added two items to the cart", "The cart shows 2 items. No errors on the page"],
    outcome: "The app worked when the agent did the same, so 0.10 USDC of the tester's bond was kept. The developer paid only the 0.05 USDC check fee.",
  },
];

function Trace({ heading, steps, failed, agent }: { heading: string; steps: string[]; failed: boolean; agent?: boolean }) {
  return (
    <div className="px-5 py-5">
      <h3 className={`mb-4 flex items-center gap-2 text-dim ${MONO_LABEL}`}>
        <i aria-hidden className={"block size-1.5 " + (agent ? "bg-violet" : "bg-ink")} />
        {heading}
      </h3>
      <ol className="flex flex-col">
        {steps.map((s, i) => {
          const last = i === steps.length - 1;
          return (
            <li key={s} className={"relative grid grid-cols-[28px_1fr] gap-2 py-1.5 text-sm " + (last && failed ? "text-no" : last && agent ? "text-ok" : "")}>
              <span aria-hidden className={"font-mono text-[12px] leading-5 " + (last && failed ? "text-no" : last && agent ? "text-ok" : "text-dim")}>
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className={last ? "font-medium" : undefined}>{s}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ReplayExample() {
  const [pick, setPick] = useState(0);
  const ex = EXAMPLES[pick];
  const reproduced = ex.verdict === "REPRODUCED";

  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-col border border-line bg-panel">
        <div className={`flex min-h-10 items-center justify-between gap-3 border-b border-line bg-raise px-4 py-2 text-mute ${MONO_LABEL}`}>
          <span className="flex items-center gap-2 text-text">
            <i aria-hidden className="block size-1.5 bg-violet" />
            Campaign: demo shop
          </span>
          <span className="border border-line bg-panel px-1.5 py-0.5">Example</span>
        </div>
        <div className="grid lg:grid-cols-[300px_1fr]">
          <div className="flex flex-col border-b border-line lg:border-r lg:border-b-0">
            <p className={`border-b border-line px-4 py-2.5 text-dim ${MONO_LABEL}`}>Reports, 2</p>
            <div role="group" aria-label="Example reports">
              {EXAMPLES.map((e, i) => (
                <button
                  key={e.title}
                  type="button"
                  aria-pressed={pick === i}
                  onClick={() => setPick(i)}
                  className={
                    "flex w-full flex-col gap-2 border-b border-l-2 border-b-line px-4 py-3.5 text-left text-sm last:border-b-0 " +
                    (pick === i ? "border-l-violet bg-raise font-medium" : "border-l-transparent hover:bg-raise")
                  }
                >
                  <span>{e.title}</span>
                  <span className="flex flex-wrap justify-between gap-2 font-normal">
                    <VerdictTag verdict={e.verdict} severity={e.severity} />
                    <span className={"font-mono text-[13px] " + (e.moneyTone === "ok" ? "text-ok" : "text-no")}>{e.money}</span>
                  </span>
                </button>
              ))}
            </div>
            <div className="mt-auto hidden flex-col gap-2 border-t border-line px-4 py-4 text-[13px] text-mute lg:flex">
              <b className={`text-text ${MONO_LABEL}`}>How to read this</b>
              <p>On the left of the report, what the tester did. On the right, what the agent saw when it did the same thing.</p>
              <p>Money moves only after the verdict: to the tester if the paths match, from their bond if they do not.</p>
            </div>
          </div>
          <div className="flex min-w-0 flex-col">
            <p className="hidden border-b border-line px-5 py-3 text-[17px] font-medium tracking-[-0.01em] lg:block">{ex.title}</p>
            <div className="grid flex-1 md:grid-cols-2 md:divide-x md:divide-line">
              <Trace heading="What the tester did" steps={ex.tester} failed />
              <div className="border-t border-line md:border-t-0">
                <Trace heading="What the agent saw doing the same" steps={ex.agent} failed={reproduced} agent />
              </div>
            </div>
            <div className="flex flex-col gap-1.5 border-t border-line bg-raise px-5 py-4" aria-live="polite">
              <span className={`text-dim ${MONO_LABEL}`}>Verdict</span>
              <span className={"flex items-center gap-2.5 text-[22px] font-medium tracking-[-0.02em] " + (reproduced ? "text-ok" : "text-no")}>
                <i aria-hidden className="block size-2.5 bg-current" />
                {VERDICT_LABEL[ex.verdict]}
                {ex.severity ? `, ${ex.severity} severity` : ""}
              </span>
              <span className="text-sm text-mute">{ex.outcome}</span>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="text-[13px] text-dim">
        Example of what a developer sees, modelled on the team&apos;s demo shop. Pick a report on the left to compare the two
        paths.
      </figcaption>
    </figure>
  );
}
