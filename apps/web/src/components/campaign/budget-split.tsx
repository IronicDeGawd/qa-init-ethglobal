// The budget as one bar: what reached testers, what the agent took as fees, what is left.
import type { BudgetSplit as Split } from "@/lib/reports";
import { Usdc } from "@/components/ui";

const pct = (part: number, total: number) => (total > 0 ? (part / total) * 100 : 0);
/** Two decimals unless that would hide a fraction of a cent (fees are 0.05 per report plus 10%), so the parts add up. */
const amount = (n: number) => (Math.abs(Math.round(n * 100) - n * 100) < 1e-6 ? n.toFixed(2) : n.toFixed(3));

const PARTS = [
  { key: "paidToTesters", label: "Paid to testers", swatch: "bg-ok" },
  { key: "fees", label: "Fees to the agent", swatch: "bg-info" },
  { key: "left", label: "Left", swatch: "bg-line" },
] as const;

export function BudgetSplit({
  split,
  feeNote,
  endNote,
}: {
  split: Split;
  feeNote: string;
  endNote: string;
}) {
  const label = `${amount(split.paidToTesters)} paid to testers, ${amount(split.fees)} in fees, ${amount(split.left)} left of ${amount(split.total)} USDC`;
  return (
    <section className="rounded-xl border border-line bg-panel" aria-labelledby="budget-h">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3 text-[13px] text-mute">
        <h2 id="budget-h" className="font-medium">
          Your budget
        </h2>
        <span>
          <Usdc amount={split.total} /> in escrow
        </span>
      </header>
      <div className="flex flex-col gap-4 px-4 py-4 sm:px-5">
        <div role="img" aria-label={label} className="flex h-3 w-full overflow-hidden rounded-full bg-line">
          {PARTS.filter((p) => p.key !== "left").map((p) => (
            <span key={p.key} className={`${p.swatch} h-full`} style={{ width: `${pct(split[p.key], split.total)}%` }} />
          ))}
        </div>
        <dl className="grid gap-3 sm:grid-cols-3">
          {PARTS.map((p) => (
            <div key={p.key} className="flex flex-col gap-0.5">
              <dt className="flex items-center gap-2 text-[13px] text-mute">
                <i aria-hidden className={`block size-2.5 rounded-sm ${p.swatch} ${p.key === "left" ? "border border-dim" : ""}`} />
                {p.label}
              </dt>
              <dd className="font-mono text-xl font-medium tracking-tight">{amount(split[p.key])} USDC</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-mute">{feeNote}</p>
        <p className="text-sm text-mute">{endNote}</p>
      </div>
    </section>
  );
}
