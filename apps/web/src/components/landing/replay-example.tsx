"use client";
// The hero: what a tester did beside what the agent saw doing the same, for two example reports.
import { useState } from "react";
import { VerdictTag } from "@/components/ui";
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
    <div className="px-5 py-4">
      <h3 className="mb-3 text-[13px] font-medium text-mute">{heading}</h3>
      <ol className="flex flex-col">
        {steps.map((s, i) => {
          const last = i === steps.length - 1;
          return (
            <li key={s} className={"relative grid grid-cols-[18px_1fr] gap-2.5 py-1.5 text-sm " + (last && failed ? "text-no" : last && agent ? "text-ok" : "")}>
              <span
                aria-hidden
                className={
                  "mt-[7px] ml-1 size-2 rounded-full " + (last && failed ? "bg-no" : last && agent ? "bg-ok" : agent ? "bg-violet" : "bg-dim")
                }
              />
              {!last ? <span aria-hidden className="absolute top-[22px] -bottom-1.5 left-[7.5px] w-px bg-line" /> : null}
              <span>{s}</span>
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
      <div className="grid overflow-hidden rounded-xl border border-line bg-panel lg:grid-cols-[300px_1fr]">
        <div className="flex flex-col border-b border-line lg:border-r lg:border-b-0">
          <p className="border-b border-line px-4 py-3 text-[13px] font-medium text-mute">Demo shop, 2 reports</p>
          <div role="group" aria-label="Example reports">
            {EXAMPLES.map((e, i) => (
              <button
                key={e.title}
                type="button"
                aria-pressed={pick === i}
                onClick={() => setPick(i)}
                className={
                  "flex w-full flex-col gap-1 border-b border-line px-4 py-3 text-left text-sm last:border-b-0 " +
                  (pick === i ? "bg-raise shadow-[inset_2px_0_0_var(--color-violet)]" : "hover:bg-raise/60")
                }
              >
                <span>{e.title}</span>
                <span className="flex justify-between gap-2 text-[13px]">
                  <VerdictTag verdict={e.verdict} severity={e.severity} />
                  <span className={"font-mono " + (e.moneyTone === "ok" ? "text-ok" : "text-no")}>{e.money}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="mt-auto hidden flex-col gap-2 border-t border-line px-4 py-4 text-[13px] text-mute lg:flex">
            <b className="font-medium text-text">How to read this</b>
            <p>On the left of the report, what the tester did. On the right, what the agent saw when it did the same thing.</p>
            <p>Money moves only after the verdict: to the tester if the paths match, from their bond if they do not.</p>
          </div>
        </div>
        <div className="flex min-w-0 flex-col">
          <p className="hidden border-b border-line px-5 py-3 text-[13px] font-medium text-mute lg:block">{ex.title}</p>
          <div className="grid flex-1 md:grid-cols-2 md:divide-x md:divide-line">
            <Trace heading="What the tester did" steps={ex.tester} failed />
            <div className="border-t border-line md:border-t-0">
              <Trace heading="What the agent saw doing the same" steps={ex.agent} failed={reproduced} agent />
            </div>
          </div>
          <div className="flex flex-col gap-1 border-t border-line bg-raise px-5 py-4" aria-live="polite">
            <span className="text-[13px] text-mute">Verdict</span>
            <span className={"text-lg font-medium " + (reproduced ? "text-ok" : "text-no")}>
              {VERDICT_LABEL[ex.verdict]}
              {ex.severity ? `, ${ex.severity} severity` : ""}
            </span>
            <span className="text-sm text-mute">{ex.outcome}</span>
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
