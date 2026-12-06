// One numbered wallet step with its real state: shared by the new-campaign form and the bond staking on /test.
import type { ReactNode } from "react";
import { HashScanLink } from "@/components/ui";
import type { Net } from "@/lib/network";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export type Step = { state: "idle" | "working" | "done" | "failed"; note?: string; tx?: string };
export const idle: Step = { state: "idle" };

export function StepRow({ n, title, hint, step, action, net }: { n: number; title: string; hint: string; step: Step; action: ReactNode; net: Net }) {
  return (
    <div className="grid grid-cols-[28px_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3.5 last:border-b-0 sm:grid-cols-[28px_minmax(0,1fr)_auto] sm:px-5">
      <span
        className={cx(
          "grid size-6 place-items-center rounded-full border font-mono text-xs",
          step.state === "done" ? "border-ok bg-ok text-[#10231a]" : step.state === "failed" ? "border-no text-no" : "border-line text-mute",
        )}
        aria-hidden
      >
        {n}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm">
          {title}
          <span className="sr-only">: {step.state === "idle" ? "not started" : step.state}</span>
        </span>
        <span className={cx("text-[13px] break-words", step.state === "failed" ? "text-no" : "text-dim")} role={step.state === "failed" ? "alert" : undefined}>
          {step.note ?? hint}
          {step.tx ? (
            <>
              {" "}
              <HashScanLink network={net} kind="transaction" id={step.tx}>
                View on HashScan
              </HashScanLink>
            </>
          ) : null}
        </span>
      </span>
      {action ? <span className="col-start-2 sm:col-start-3">{action}</span> : null}
    </div>
  );
}
