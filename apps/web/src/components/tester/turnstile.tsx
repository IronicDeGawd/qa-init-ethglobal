"use client";
// Cloudflare Turnstile on qa-init's own site: loads Cloudflare's script once, renders one widget, reports its token.
// The token is null until the check passes and again after it expires or fails (the widget then resets itself).
import { useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
// Cloudflare's always-pass test key when no real one is set.
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "1x00000000000000000000AA";

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("no turnstile")));
    s.onerror = () => reject(new Error("could not load the check"));
    document.head.appendChild(s);
  }).catch((e) => {
    loading = null; // a later mount may try again
    document.querySelector(`script[src="${SCRIPT_SRC}"]`)?.remove();
    throw e;
  });
  return loading;
}

/**
 * The person check. `onToken` gets the token once the check passes and null when it expires or fails.
 * Changing `resetKey` resets the widget (after the API refused a token).
 */
export function Turnstile({ onToken, resetKey = 0 }: { onToken: (token: string | null) => void; resetKey?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const report = useRef(onToken);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    report.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let gone = false;
    loadTurnstile().then(
      (ts) => {
        if (gone || !box.current) return;
        widget.current = ts.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: "light",
          callback: (token: string) => report.current(token),
          "expired-callback": () => {
            report.current(null);
            if (widget.current) ts.reset(widget.current);
          },
          "error-callback": () => {
            report.current(null);
            if (widget.current) ts.reset(widget.current);
          },
        });
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey === 0 || !widget.current) return;
    report.current(null);
    window.turnstile?.reset(widget.current);
  }, [resetKey]);

  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="min-h-[65px]" />
      {failed ? (
        <p role="alert" className="text-[13px] text-no">
          The person check could not load. Check that nothing blocks challenges.cloudflare.com, then reload the page.
        </p>
      ) : null}
    </div>
  );
}
