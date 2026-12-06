"use client";
import { useCallback, useState } from "react";
import { Button, Card, RailTag } from "@/components/ui";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import { HandoffError, handoffUrl, startHandoff } from "@/lib/handoff";
import { appLabel, budgetLeft, fmtUsdc, getCampaigns, getTester, openCampaigns, timeLeft, type Campaign } from "@/lib/public-api";
import type { Net } from "@/lib/network";
import { railOf, showRailTag, tachiTesterHint } from "@/lib/rail";
import type { SavedTester } from "@/lib/tester-store";
import { Turnstile } from "./turnstile";

const COLS = "md:grid-cols-[minmax(0,1.6fr)_5rem_minmax(0,1.3fr)_6.5rem_5rem_auto]";

/** Where on this page the tester fixes each kind of refusal. */
const FIX_LINK: Partial<Record<HandoffError["kind"], { href: string; label: string }>> = {
  bond: { href: "#tester-profile", label: "Go to the bond in your profile" },
  "tachi-address": { href: "#tachi", label: "Go to the Tachi part of your profile" },
  "tachi-bond": { href: "#tachi", label: "Go to the Tachi part of your profile" },
};

/** The person check and the button that hands the tester over to the app with a one-time pass. */
function StartPanel({ id, network, campaign, saved }: { id: string; network: Net; campaign: Campaign; saved: SavedTester & { key: string } }) {
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<HandoffError | null>(null);
  const onToken = useCallback((t: string | null) => setToken(t), []);

  async function start() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const h = await startHandoff(network, { campaignId: campaign.id, testerId: saved.id, testerKey: saved.key, turnstileToken: token });
      setLeaving(true);
      // Same tab: a new tab opened after an await is blocked as a pop-up.
      window.location.assign(handoffUrl(h.appUrl, h.pass));
    } catch (e) {
      setError(e instanceof HandoffError ? e : new HandoffError(0, "other", e instanceof Error ? e.message : String(e)));
      // A token is single-use and the API may have spent it, so every refusal asks for a fresh check.
      setToken(null);
      setResetKey((k) => k + 1);
      setBusy(false);
    }
  }

  const fix = error ? FIX_LINK[error.kind] : undefined;
  return (
    <div id={id} role="cell" className="flex flex-col gap-3 border-t border-dashed border-line pt-3 md:col-span-full">
      <p className="text-mute">We check you are a person here, then open the app with a one-time pass. Only that session is recorded.</p>
      <Turnstile onToken={onToken} resetKey={resetKey} />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={start} disabled={!token || busy}>
          {leaving ? "Opening the app" : busy ? "Starting" : "Open the app and start"}
        </Button>
        {!token && !busy ? <span className="text-[13px] text-dim">The button turns on once the check above has passed.</span> : null}
      </div>
      {leaving ? (
        <p role="status" className="text-[13px] text-ok">
          Session created. Opening {appLabel(campaign.appUrl).name} now.
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="flex flex-col gap-1 border border-no/30 bg-no/5 px-3 py-2 text-[13px] text-no">
          <span>{error.message}</span>
          {fix ? (
            <a href={fix.href} className="text-violet underline decoration-violet/35 underline-offset-[3px] hover:decoration-violet">
              {fix.label}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function OpenCampaigns({ network, saved }: { network: Net; saved?: SavedTester | null }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const withKey = saved && saved.key ? (saved as SavedTester & { key: string }) : null;
  const campaigns = useLive(() => getCampaigns(network), network);
  const open = campaigns.state === "ok" ? openCampaigns(campaigns.data) : [];
  // The tester's Tachi address and bond, read only when a Tachi campaign is open, for the hint under it.
  const anyTachi = open.some((c) => railOf(c) === "tachi");
  const testerId = anyTachi && saved ? saved.id : null;
  const tester = useLive(() => (testerId ? getTester(network, testerId) : Promise.resolve(null)), `${network}:${testerId}`);
  let tachiHint: string | null = null;
  if (anyTachi && saved === null) tachiHint = tachiTesterHint(null);
  else if (anyTachi && saved && tester.state === "ok") tachiHint = tachiTesterHint(tester.data);

  return (
    <Card title="Open campaigns" aside={campaigns.state === "ok" ? `${open.length} open on ${network}` : undefined}>
      {campaigns.state === "loading" ? (
        <Loading>Loading campaigns from the {network} API.</Loading>
      ) : campaigns.state === "error" ? (
        <ApiDown what="campaigns" network={network} error={campaigns.error} status={campaigns.status} onRetry={campaigns.reload} />
      ) : open.length === 0 ? (
        <p className="px-4 py-5 text-sm text-mute">
          No campaign is open on {network} right now.{" "}
          {campaigns.data.length > 0
            ? `All ${campaigns.data.length} on record have ended, run out of budget, or point at an address only their developer can open.`
            : "None has been created yet."}{" "}
          New ones appear here as soon as a developer funds one. Register and stake your bond meanwhile, so you can start straight away.
        </p>
      ) : (
        <div role="table" aria-label="Open campaigns">
          <div role="row" className={`hidden gap-4 border-b border-line px-4 py-2.5 text-[13px] text-mute md:grid ${COLS}`}>
            <span role="columnheader">App</span>
            <span role="columnheader">Per session</span>
            <span role="columnheader">Per bug: low / medium / high</span>
            <span role="columnheader">Budget left</span>
            <span role="columnheader">Ends in</span>
            <span role="columnheader">
              <span className="sr-only">Start</span>
            </span>
          </div>
          {open.map((c) => {
            const app = appLabel(c.appUrl);
            const b = c.payouts.bug;
            const panelId = `start-${c.id}`;
            return (
              <div role="row" key={c.id} className={`grid grid-cols-1 gap-1.5 border-b border-line px-4 py-3 text-sm last:border-b-0 md:items-center md:gap-4 ${COLS}`}>
                <span role="cell" className="flex min-w-0 flex-col">
                  <span>{app.name}</span>
                  <span className="truncate font-mono text-[13px] text-mute">{app.host}</span>
                  {showRailTag(network, c) ? <RailTag rail={railOf(c)} /> : null}
                  {tachiHint && railOf(c) === "tachi" ? <span className="text-[13px] text-wait">{tachiHint}</span> : null}
                </span>
                <span role="cell" className="font-mono">
                  <span className="text-mute md:hidden">Per session </span>
                  {c.payouts.session > 0 ? c.payouts.session.toFixed(2) : <span className="text-mute">none</span>}
                </span>
                <span role="cell" className="font-mono">
                  <span className="text-mute md:hidden">Per bug </span>
                  {b.low.toFixed(2)} / {b.medium.toFixed(2)} / {b.high.toFixed(2)}
                </span>
                <span role="cell" className="font-mono">
                  <span className="text-mute md:hidden">Budget left </span>
                  {fmtUsdc(budgetLeft(c))}
                </span>
                <span role="cell">
                  <span className="text-mute md:hidden">Ends in </span>
                  {timeLeft(c.endsAt)}
                </span>
                <span role="cell">
                  <Button
                    className="px-3.5"
                    disabled={!withKey}
                    aria-expanded={withKey ? openId === c.id : undefined}
                    aria-controls={withKey && openId === c.id ? panelId : undefined}
                    onClick={() => setOpenId(openId === c.id ? null : c.id)}
                  >
                    Start session<span className="sr-only"> on {app.name}</span>
                  </Button>
                </span>
                {withKey && openId === c.id ? (
                  <StartPanel key={`${network}:${c.id}`} id={panelId} network={network} campaign={c} saved={withKey} />
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {saved !== undefined && !withKey && open.length > 0 ? (
        <p className="border-t border-line px-4 py-3 text-[13px] text-wait">
          {saved
            ? "Starting a session needs your tester key, and this device does not have it. Forget this tester above and add it again with the key."
            : "Register above, or add a tester id and key you already have, to start a session."}
        </p>
      ) : null}
      <p className="border-t border-line px-4 py-3 text-[13px] text-dim">
        Start session checks you are a person here on qa-init, then opens the app&apos;s private /tester page with a one-time pass, so
        you never paste your key into the app. Only that session is recorded. Amounts are in USDC.
      </p>
    </Card>
  );
}
