"use client";
// Tester home: what a tester does, registration with the key shown once, bond status, open campaigns, and an honest
// note about reports. Serves both bug testers and consumers who just use apps.
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, Explain } from "@/components/ui";
import { NetworkTabs, networkNote } from "@/components/books/live";
import type { Network } from "@/lib/public-api";
import { forgetTester, loadTester, saveTester, type SavedTester } from "@/lib/tester-store";
import { OpenCampaigns } from "./open-campaigns";
import { TesterProfilePanel } from "./profile";
import { ExistingTesterForm, KeyOnce, RegisterForm } from "./register";

const STEPS = [
  {
    title: "Register with your Hedera account",
    body: "You get a tester id and a secret tester key. Together they prove a session is yours, and payouts go to that account.",
  },
  {
    title: "Stake the 0.50 USDC bond",
    body: "The bond is a refundable deposit held by the escrow, the contract that holds all the money. If the agent cannot reproduce a report you sent, 0.10 USDC of it is kept. Withdraw the rest any time.",
  },
  {
    title: "Pick a campaign and use the app",
    body: "Open the app's private tester page, paste your id and key, and use it. Report bugs from the floating button, or just use it for real and earn the session reward where a campaign offers one.",
  },
];

export function TesterHome() {
  const [network, setNetwork] = useState<Network>("testnet");
  // undefined until this browser's storage has been read, so the server render and the first client render match.
  const [saved, setSaved] = useState<SavedTester | null | undefined>(undefined);
  const [freshKey, setFreshKey] = useState<{ id: string; key: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setSaved(loadTester(window.localStorage, network));
    setFreshKey(null);
    setNotice(null);
  }, [network]);

  function onRegistered(t: Omit<SavedTester, "savedAt">) {
    setSaved(saveTester(window.localStorage, network, t));
    if (t.key) setFreshKey({ id: t.id, key: t.key });
    else
      setNotice(
        `This account was already registered as tester ${t.id}. Its key was shown once, when it was first registered, and cannot be shown again. If you saved it, forget this tester and add it again with the key.`,
      );
  }
  function onExisting(t: Omit<SavedTester, "savedAt">) {
    setSaved(saveTester(window.localStorage, network, t));
    setNotice(null);
  }
  function onForget() {
    forgetTester(window.localStorage, network);
    setSaved(null);
    setFreshKey(null);
    setNotice(null);
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex max-w-2xl flex-col gap-2">
          <h1 className="text-2xl font-medium tracking-tight">Test and earn</h1>
          <p className="text-[17px] leading-snug">
            Use real web apps and get paid in USDC: for each bug you report that an AI agent can see too, or simply for each genuine
            session of real use where a campaign offers it.
          </p>
        </div>
        <div className="flex flex-col items-start gap-1.5 sm:items-end">
          <NetworkTabs value={network} onChange={setNetwork} label="Which network to test on" />
          <span className="text-[13px] text-dim">
            {network === "testnet" ? "Testnet pays test USDC with no value: good for trying it." : `Mainnet pays ${networkNote(network)}.`}
          </span>
        </div>
      </header>

      <Card title="How it works" aside={saved ? "step 1 done" : "three steps"}>
        <ol>
          {STEPS.map((s, i) => {
            const done = i === 0 && !!saved;
            return (
              <li key={s.title} className="grid grid-cols-[28px_1fr] gap-3.5 border-b border-line px-4 py-3.5 last:border-b-0">
                <span
                  className={
                    "grid size-6 place-items-center rounded-full border font-mono text-xs " +
                    (done ? "border-ok bg-ok text-[#10231a]" : "border-line text-mute")
                  }
                  aria-label={done ? `Step ${i + 1}, done` : `Step ${i + 1}`}
                >
                  {i + 1}
                </span>
                <span className="flex flex-col gap-0.5 text-sm">
                  <span className="font-medium">{s.title}</span>
                  <span className="text-mute">{s.body}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </Card>

      <Explain title="Testing for bugs or just using apps?">
        Both start the same way and both need the bond for now: the API refuses a session without it, even when you only plan to use
        the app. Bug testers earn by severity; everyday users earn the per-session reward, paid after the agent checks the session
        looks like real use.
      </Explain>

      {saved === undefined ? null : saved ? (
        <>
          {freshKey ? <KeyOnce id={freshKey.id} testerKey={freshKey.key} onDone={() => setFreshKey(null)} /> : null}
          {notice ? (
            <p role="status" className="rounded-xl border border-line bg-raise px-4 py-3 text-sm text-wait">
              {notice}
            </p>
          ) : null}
          <TesterProfilePanel network={network} saved={saved} onForget={onForget} />
        </>
      ) : (
        <Card title={`Register on ${network}`}>
          <div className="flex flex-col gap-5 px-4 py-4">
            <RegisterForm network={network} onSaved={onRegistered} />
            <details className="group border-t border-line pt-4">
              <summary className="cursor-pointer text-sm text-violet">Use a tester id you already have</summary>
              <div className="pt-3">
                <ExistingTesterForm network={network} onSaved={onExisting} />
              </div>
            </details>
          </div>
        </Card>
      )}

      <OpenCampaigns network={network} />

      <Card title="Your reports">
        <p className="px-4 py-5 text-sm text-mute">
          Your reports cannot be listed here yet: the API has no way to look reports up by tester. Every verdict is public on the
          agent&apos;s verdicts topic (the link is at the bottom of the{" "}
          <Link className="text-violet underline-offset-2 hover:underline" href="/books">
            agent books
          </Link>
          ), and paid bugs and sessions arrive in your account as USDC, which the Earned figure above adds up.
        </p>
      </Card>
    </div>
  );
}
