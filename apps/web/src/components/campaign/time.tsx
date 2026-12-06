"use client";
// Times that depend on the browser clock and locale render only after mount, so server and browser HTML match.
import { useEffect, useState } from "react";
import { durationText } from "@/lib/developer-api";

/** The current time once mounted, refreshed every 30 s; null during the server render. */
export function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "ends in 41 min" or "ended 5 Dec, 15:33"; with `bareEnded`, just "5 Dec, 15:33" once ended (after an "Ended" label). */
export function EndsAt({ iso, bareEnded }: { iso: string; bareEnded?: boolean }) {
  const now = useNow();
  if (now == null) return null;
  const at = new Date(iso).getTime();
  return <>{at > now ? `ends in ${durationText(at - now)}` : `${bareEnded ? "" : "ended "}${formatWhen(iso)}`}</>;
}
