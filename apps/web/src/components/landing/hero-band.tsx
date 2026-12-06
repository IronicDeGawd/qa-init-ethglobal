// The dark band at the top of the landing page: a grid of square cells, some lit in blues, slowly changing, with the
// page's navigation sitting on it as small mono tabs. The grid is decoration only (aria-hidden) and holds still under
// prefers-reduced-motion (globals.css stops every animation). Server component: the pattern is fixed at build time.
import type { CSSProperties } from "react";
import { NetLink } from "@/components/net";
import { MONO_LABEL } from "@/components/ui";
import { Mark } from "@/components/logo";

const COLS = 40;
const ROWS = 8;
const BLUES = ["#111a4f", "#17279a", "#2236d6", "#2b45f5", "#5068ff"];

// A small seeded generator so the pattern is the same on every render (no hydration mismatch).
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Cell = { color?: string; style?: CSSProperties };

// Lit cells follow a slow wave across the band, brighter near its middle, with a few loose cells around it.
const CELLS: Cell[] = (() => {
  const rnd = seeded(20261206);
  const cells: Cell[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const crest = 4.3 + 2.1 * Math.sin(c / 4.6 + 0.4) + 0.9 * Math.sin(c / 1.9);
      const d = Math.abs(r - crest) - rnd() * 1.1;
      const level = d < 0.35 ? 3 + (rnd() < 0.18 ? 1 : 0) : d < 1.0 ? 2 : d < 1.7 ? 1 : rnd() < 0.05 ? 0 : -1;
      const fade = rnd();
      if (level >= 0) {
        const style: CSSProperties | undefined =
          fade < 0.4 ? { animation: `qa-cell-fade ${(5 + rnd() * 7).toFixed(1)}s ease-in-out ${(-rnd() * 12).toFixed(1)}s infinite alternate` } : undefined;
        cells.push({ color: BLUES[level], style });
      } else if (fade < 0.04) {
        cells.push({ color: BLUES[2], style: { opacity: 0, animation: `qa-cell-flash ${(7 + rnd() * 6).toFixed(1)}s ease-in-out ${(-rnd() * 13).toFixed(1)}s infinite` } });
      } else {
        cells.push({});
      }
    }
  }
  return cells;
})();

function CellGrid() {
  return (
    <div
      aria-hidden
      className="absolute inset-0 grid content-start gap-px overflow-hidden bg-[#1a1d27] [--cell:30px] md:[--cell:38px]"
      style={{ gridTemplateColumns: `repeat(${COLS}, var(--cell))`, gridAutoRows: "var(--cell)" }}
    >
      {CELLS.map((cell, i) => (
        <span key={i} className="bg-ink">
          {cell.color ? <span className="block size-full" style={{ background: cell.color, ...cell.style }} /> : null}
        </span>
      ))}
    </div>
  );
}

const TABS = [
  { href: "#how", label: "How it works", wide: true },
  { href: "#pricing", label: "Pricing", wide: true },
  { href: "/books", label: "Agent books" },
  { href: "/test", label: "Test and earn" },
];

const TICKER = [
  "Real testers use your app",
  "An agent repeats every bug report in its own browser",
  "Testers are paid only for bugs the agent sees",
  "Paid in USDC on Hedera",
  "Every verdict is posted in public",
];

const TAB = "border border-white/15 bg-ink px-2 py-1 text-[#c9ccd3] hover:border-white/40 hover:text-white";

export function HeroBand() {
  return (
    <div className="relative isolate overflow-hidden bg-ink text-white">
      <CellGrid />
      <div className="relative mx-auto flex h-[248px] w-full max-w-[1200px] flex-col px-5 sm:px-8 md:h-[312px]">
        <nav aria-label="Main" className="flex items-start justify-between gap-4 pt-4">
          <ul className={`flex flex-wrap gap-1 ${MONO_LABEL}`}>
            <li>
              <a href="#top" aria-current="page" className="block border border-violet bg-violet px-2 py-1 text-white">
                <span aria-hidden>&lt;</span>Home<span aria-hidden>&gt;</span>
              </a>
            </li>
            {TABS.map((t) => (
              <li key={t.label} className={t.wide ? "hidden md:block" : undefined}>
                {t.href.startsWith("#") ? (
                  <a href={t.href} className={`block ${TAB}`}>
                    {t.label}
                  </a>
                ) : (
                  <NetLink href={t.href} className={`block ${TAB}`}>
                    {t.label}
                  </NetLink>
                )}
              </li>
            ))}
          </ul>
          <NetLink
            href="/campaigns/new"
            className={`hidden shrink-0 items-center gap-2 bg-white sm:flex px-2.5 py-1 text-ink hover:bg-violet hover:text-white ${MONO_LABEL}`}
          >
            <i aria-hidden className="block size-1.5 bg-current" />
            Start a campaign
          </NetLink>
        </nav>
        <div className="mt-auto flex items-end justify-between gap-4 pb-6 md:pb-8">
          <p className="flex items-center gap-3">
            <span className="flex items-center gap-2.5 text-[30px] leading-none font-medium tracking-[-0.04em] md:text-[40px]">
              <Mark className="size-[0.95em] shrink-0" tick="currentColor" />
              qa-init
            </span>
            <span className={`border border-white/20 bg-ink px-1.5 py-0.5 text-[#c9ccd3] ${MONO_LABEL}`}>on Hedera</span>
          </p>
          <span className={`hidden bg-ink px-1.5 py-0.5 text-[#c9ccd3] md:block ${MONO_LABEL}`}>Built for ETHGlobal Agentic Markets</span>
        </div>
      </div>
      <div aria-hidden className="relative h-8 overflow-hidden border-t border-white/10 bg-ink">
        <div className={`flex h-full w-max animate-[qa-ticker_70s_linear_infinite] items-center text-faint ${MONO_LABEL}`}>
          {[0, 1].map((copy) =>
            TICKER.map((t) => (
              <span key={`${copy}-${t}`} className="flex items-center gap-3 pr-10 whitespace-nowrap">
                <i className="block size-1.5 bg-violet" />
                {t}
              </span>
            )),
          )}
        </div>
      </div>
    </div>
  );
}
