"use client";
// Client-side loading of live API data, plus the loading / API-down states every public page shares. The network
// switch now lives in components/net.tsx. Data is fetched in the browser so a page never shows numbers baked in at build time.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui";
import { ApiError } from "@/lib/public-api";
import type { Net } from "@/lib/network";

export type Live<T> =
  | { state: "loading"; reload: () => void }
  | { state: "ok"; data: T; reload: () => void }
  | { state: "error"; error: string; status: number; reload: () => void };

/** Runs `load` on mount and whenever `key` changes; `reload` runs it again. Stale results are dropped. */
export function useLive<T>(load: () => Promise<T>, key: string): Live<T> {
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<{ key: string; tick: number; value: Live<T> } | null>(null);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setResult({ key, tick, value: { state: "ok", data, reload } }),
      (e: unknown) =>
        live &&
        setResult({
          key,
          tick,
          value: { state: "error", error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : 0, reload },
        }),
    );
    return () => {
      live = false;
    };
    // `load` is recreated every render; `key` is what decides when to fetch again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, reload]);

  if (!result || result.key !== key || result.tick !== tick) return { state: "loading", reload };
  return result.value;
}

const NETWORK_NOTE: Record<Net, string> = {
  mainnet: "real USDC",
  testnet: "test USDC with no value",
};

/**
 * Two-way switch between Hedera mainnet and testnet.
 * DISABLED (2026-12-06): no longer used. The books and tester pages follow the one app-wide switch in
 * components/net.tsx (NetworkSwitch). Kept until its removal is confirmed.
 */
export function NetworkTabs({ value, onChange, label = "Network" }: { value: Net; onChange: (n: Net) => void; label?: string }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-line bg-panel p-0.5 text-sm">
      {(["mainnet", "testnet"] as const).map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={value === n}
          onClick={() => onChange(n)}
          title={`Hedera ${n}: ${NETWORK_NOTE[n]}`}
          className={
            "min-h-9 rounded-md px-3 font-medium " + (value === n ? "bg-raise text-text shadow-[inset_0_0_0_1px_var(--color-line)]" : "text-mute hover:text-text")
          }
        >
          {n === "mainnet" ? "Mainnet" : "Testnet"}
        </button>
      ))}
    </div>
  );
}

export const networkNote = (n: Net) => NETWORK_NOTE[n];

/** What is being loaded, in words, with a quiet pulse. */
export function Loading({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2.5 px-4 py-5 text-sm text-mute">
      <span aria-hidden className="size-2 animate-pulse rounded-full bg-violet" />
      {children}
    </p>
  );
}

/** The API could not be reached or refused: say which, keep the reader moving, offer a retry. */
export function ApiDown({ what, network, error, status, onRetry }: { what: string; network: Net; error: string; status: number; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 px-4 py-5 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-mute">
        <b className="font-medium text-text">Could not load {what}.</b>{" "}
        {status === 0
          ? `The ${network} API did not answer. It may be restarting; try again in a minute.`
          : `The ${network} API replied with an error: ${error}.`}
      </p>
      <Button look="quiet" onClick={onRetry} className="shrink-0">
        Try again
      </Button>
    </div>
  );
}
