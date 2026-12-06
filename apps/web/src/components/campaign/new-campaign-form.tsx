"use client";
// New campaign: where the app is, what a bug is worth, then fund it from a wallet in numbered steps and register it.
// Every step shows its real state; a step is only "done" when the network or the API confirmed it.
import { useEffect, useId, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ButtonLink } from "@/components/ui";
import {
  budgetCoverage,
  campaignIdFromLogs,
  DEFAULT_FEES,
  DURATIONS,
  encodeAllowance,
  encodeApprove,
  encodeBalanceOf,
  encodeCreateCampaign,
  longZeroAddress,
  registerCampaign,
  toMicroUsdc,
  validateCampaignForm,
  type AgentInfo,
  type CampaignForm,
  type CampaignPlan,
  type InstallCheck,
  type RegisteredCampaign,
} from "@/lib/developer-api";
import { saveDeveloper } from "@/lib/developer-store";
import { apiBase, NET_INFO, withNet, type Net } from "@/lib/network";
import { isEvmAddress } from "@/lib/public-api";
import { tachiFundCommand, tachiRail, type Rail } from "@/lib/rail";
import { CommandBlock } from "@/components/tester/command-block";
import { idle, StepRow, type Step } from "./step-row";
import { accountIdFor, connectWallet, getWallet, readCall, sendAndWait, walletErrorText } from "./wallet";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
const INPUT = "min-h-10 w-full min-w-0 rounded-lg border border-line bg-bg px-3 text-sm";
const fundedKey = (net: Net) => `qa-init:funded:${net}`;


export function NewCampaignForm({ net, agent }: { net: Net; agent: AgentInfo | null }) {
  const router = useRouter();
  const fees = agent?.fees ?? DEFAULT_FEES;
  const [form, setForm] = useState<CampaignForm>({
    appUrl: "",
    username: "",
    password: "",
    session: "0.25",
    low: "1.00",
    medium: "2.00",
    high: "3.00",
    budget: "10",
    durationSec: 24 * 3600,
  });
  const [touched, setTouched] = useState(false);
  const [check, setCheck] = useState<(InstallCheck & { forUrl: string }) | { state: "checking"; forUrl: string } | null>(null);
  const [account, setAccount] = useState<{ evm: string; id: string | null } | null>(null);
  const [steps, setSteps] = useState<{ connect: Step; approve: Step; fund: Step; register: Step }>({
    connect: idle,
    approve: idle,
    fund: idle,
    register: idle,
  });
  const [funded, setFunded] = useState<{ chainCampaignId: number; developerAccountId: string } | null>(null);
  const [created, setCreated] = useState<RegisteredCampaign | null>(null);
  const [manual, setManual] = useState({ chainCampaignId: "", developerAccountId: "" });
  const [hasWallet, setHasWallet] = useState<boolean | null>(null);
  // Testnet only, and only when the API lists the Tachi rail: where the budget lives.
  const tachi = tachiRail(agent, net);
  const [rail, setRail] = useState<Rail>("hedera");
  const onTachi = !!tachi && rail === "tachi";

  const { errors, plan } = validateCampaignForm(form, fees);
  const set = (k: keyof CampaignForm) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: k === "durationSec" ? Number(e.target.value) : e.target.value }));
  const setStep = (k: keyof typeof steps, s: Step) => setSteps((all) => ({ ...all, [k]: s }));

  useEffect(() => {
    // Wallet presence and an unfinished funding from earlier in this tab are only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasWallet(getWallet() !== null);
    const saved = sessionStorage.getItem(fundedKey(net));
    if (saved) {
      try {
        const v = JSON.parse(saved) as { chainCampaignId: number; developerAccountId: string };
        setManual({ chainCampaignId: String(v.chainCampaignId), developerAccountId: v.developerAccountId });
      } catch {
        sessionStorage.removeItem(fundedKey(net));
      }
    }
  }, [net]);

  const runCheck = async () => {
    const forUrl = form.appUrl;
    setCheck({ state: "checking", forUrl });
    const res = await fetch("/campaigns/new/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ appUrl: forUrl }) })
      .then((r) => r.json() as Promise<InstallCheck>)
      .catch(() => ({ state: "unreachable", message: "The check itself failed. Try again in a moment." }) as InstallCheck);
    setCheck({ ...res, forUrl });
  };

  const register = async (p: CampaignPlan, chainCampaignId: number, developerAccountId: string, onRail?: "tachi") => {
    setStep("register", { state: "working", note: "Registering the campaign with qa-init." });
    const out = await registerCampaign(net, {
      appUrl: p.appUrl,
      developerAccountId,
      chainCampaignId,
      payouts: p.payouts,
      testAccount: p.testAccount,
      endsAt: new Date(Date.now() + p.durationSec * 1000).toISOString(),
      // Sent only for Tachi, so the Hedera request stays exactly as it was.
      ...(onRail ? { rail: onRail } : {}),
    });
    if ("error" in out) {
      setStep("register", { state: "failed", note: out.error });
      return;
    }
    sessionStorage.removeItem(fundedKey(net));
    // Pre-fills "Show only campaigns funded by" on the campaigns list.
    saveDeveloper(localStorage, net, developerAccountId);
    setStep("register", { state: "done" });
    setCreated(out.campaign);
  };

  const connect = async () => {
    const w = getWallet();
    if (!w) return;
    setStep("connect", { state: "working", note: "Waiting for your wallet." });
    try {
      const evm = await connectWallet(w, net);
      const id = await accountIdFor(net, evm);
      setAccount({ evm, id });
      setStep(
        "connect",
        id
          ? { state: "done" }
          : { state: "failed", note: "Connected, but Hedera does not know this address yet. Send it a little HBAR first so the account exists." },
      );
    } catch (e) {
      setStep("connect", { state: "failed", note: walletErrorText(e) });
    }
  };

  const approve = async () => {
    const w = getWallet();
    if (!w || !account || !plan || !agent) return;
    const token = longZeroAddress(agent.usdcTokenId);
    const escrow = longZeroAddress(agent.escrowContractId);
    const amount = toMicroUsdc(plan.budgetUsdc);
    setStep("approve", { state: "working", note: "Checking your USDC balance." });
    try {
      const balance = await readCall(w, token, encodeBalanceOf(account.evm));
      if (balance < amount) {
        setStep("approve", { state: "failed", note: `Your wallet holds ${(Number(balance) / 1e6).toFixed(2)} USDC; the budget needs ${plan.budgetUsdc.toFixed(2)}.` });
        return;
      }
      if ((await readCall(w, token, encodeAllowance(account.evm, escrow))) >= amount) {
        setStep("approve", { state: "done", note: "The escrow is already allowed to take this amount." });
        return;
      }
      setStep("approve", { state: "working", note: "Confirm in your wallet, then wait a few seconds for Hedera." });
      const { hash } = await sendAndWait(w, account.evm, token, encodeApprove(escrow, amount), 1_000_000);
      setStep("approve", { state: "done", tx: hash });
    } catch (e) {
      setStep("approve", { state: "failed", note: e instanceof Error && !("code" in e) ? e.message : walletErrorText(e) });
    }
  };

  const fund = async () => {
    const w = getWallet();
    if (!w || !account?.id || !plan || !agent) return;
    const escrow = longZeroAddress(agent.escrowContractId);
    setStep("fund", { state: "working", note: "Confirm in your wallet, then wait a few seconds for Hedera." });
    try {
      const { hash, receipt } = await sendAndWait(w, account.evm, escrow, encodeCreateCampaign(toMicroUsdc(plan.budgetUsdc), plan.durationSec), 2_000_000);
      const chainCampaignId = campaignIdFromLogs(receipt.logs ?? [], escrow);
      if (chainCampaignId === null) {
        setStep("fund", { state: "failed", tx: hash, note: "The funding went through, but its campaign number was not found in the receipt. Find it on HashScan and register below." });
        return;
      }
      const record = { chainCampaignId, developerAccountId: account.id };
      sessionStorage.setItem(fundedKey(net), JSON.stringify(record));
      setFunded(record);
      setManual({ chainCampaignId: String(chainCampaignId), developerAccountId: account.id });
      setStep("fund", { state: "done", tx: hash, note: `Escrow campaign #${chainCampaignId} holds your budget.` });
      await register(plan, chainCampaignId, account.id);
    } catch (e) {
      setStep("fund", { state: "failed", note: e instanceof Error && !("code" in e) ? e.message : walletErrorText(e) });
    }
  };

  if (created) return <KeyScreen campaign={created} net={net} onOpen={() => router.push(withNet(`/campaigns/${encodeURIComponent(created.id)}`, net))} />;

  const showErrors = touched;
  const coverage = plan ? budgetCoverage(plan.budgetUsdc, plan.payouts, fees) : "";
  const formReady = !!plan;
  const checkCurrent = check && check.forUrl === form.appUrl ? check : null;

  return (
    <form
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
      }}
      onBlur={() => setTouched(true)}
    >
      <Section n={1} title="Your app">
        <div className="flex flex-col gap-4">
          <Field label="App address, as normal users open it" error={showErrors ? errors.appUrl : undefined}>
            {(id) => (
              <div className="flex flex-wrap gap-2">
                <input id={id} name="appUrl" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://my-app.example.com" value={form.appUrl} onChange={set("appUrl")} className={cx(INPUT, "flex-1")} />
                <Button look="quiet" onClick={runCheck} disabled={!form.appUrl.trim() || checkCurrent?.state === "checking"}>
                  {checkCurrent?.state === "checking" ? "Checking" : "Check the install"}
                </Button>
              </div>
            )}
          </Field>
          <p className={cx("text-[13px]", !checkCurrent ? "text-dim" : checkCurrent.state === "found" ? "text-ok" : checkCurrent.state === "checking" ? "text-mute" : "text-wait")} role="status">
            {!checkCurrent
              ? "The check looks for the private /tester page that the qa-init package adds (run npx qa-init in your project). Testers start there."
              : checkCurrent.state === "checking"
                ? `Looking for ${form.appUrl.replace(/\/$/, "")}/tester.`
                : `${checkCurrent.message}${checkCurrent.state === "found" ? "" : " You can still continue; testers will need that page to start."}`}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Test account username, optional" error={showErrors ? errors.username : undefined}>
              {(id) => <input id={id} autoComplete="off" value={form.username} onChange={set("username")} placeholder="only if your app needs sign-in" className={INPUT} />}
            </Field>
            <Field label="Test account password, optional">
              {(id) => <input id={id} type="password" autoComplete="new-password" value={form.password} onChange={set("password")} className={INPUT} />}
            </Field>
          </div>
          <p className="text-[13px] text-dim">The agent signs in with this account when it repeats a bug. Use a throwaway account, never a real one.</p>
        </div>
      </Section>

      <Section n={2} title="What you pay, in USDC" aside="1 USDC is a digital dollar, worth about 1 US dollar">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Field label="Genuine session" error={showErrors ? errors.session : undefined}>
              {(id) => <input id={id} inputMode="decimal" autoComplete="off" value={form.session} onChange={set("session")} className={cx(INPUT, "font-mono")} />}
            </Field>
            <Field label="Low bug" error={showErrors ? errors.low : undefined}>
              {(id) => <input id={id} inputMode="decimal" autoComplete="off" value={form.low} onChange={set("low")} className={cx(INPUT, "font-mono")} />}
            </Field>
            <Field label="Medium bug" error={showErrors ? errors.medium : undefined}>
              {(id) => <input id={id} inputMode="decimal" autoComplete="off" value={form.medium} onChange={set("medium")} className={cx(INPUT, "font-mono")} />}
            </Field>
            <Field label="High bug" error={showErrors ? errors.high : undefined}>
              {(id) => <input id={id} inputMode="decimal" autoComplete="off" value={form.high} onChange={set("high")} className={cx(INPUT, "font-mono")} />}
            </Field>
          </div>
          <p className="text-[13px] text-dim">
            A genuine session is a real look around your app; the agent reviews each visit and pays this reward only for genuine ones. Bug
            payouts go to a tester only when the agent sees the bug itself. On top of each payout the agent keeps{" "}
            {Math.round(fees.payoutFeeRate * 100)}%, and it charges {fees.reportFeeUsdc.toFixed(2)} USDC per report it checks.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Budget" error={showErrors ? errors.budget : undefined} hint={coverage || undefined}>
              {(id) => <input id={id} inputMode="decimal" autoComplete="off" value={form.budget} onChange={set("budget")} className={cx(INPUT, "font-mono")} />}
            </Field>
            <Field label="Runs for" hint="Whatever is left when it ends goes back to your wallet by itself.">
              {(id) => (
                <select id={id} value={form.durationSec} onChange={set("durationSec")} className={INPUT}>
                  {DURATIONS.map((d) => (
                    <option key={d.seconds} value={d.seconds}>
                      {d.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </div>
      </Section>

      {tachi ? (
        <fieldset className="flex flex-col gap-2 rounded-xl border border-line bg-panel px-4 py-4 sm:px-5">
          <legend className="float-left mb-1 w-full text-sm font-medium">Where the budget lives</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                ["hedera", "Hedera testnet (browser wallet)"],
                ["tachi", "Bitcoin · Tachi Signet (command line)"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm has-checked:border-violet has-focus-visible:outline-2 has-focus-visible:outline-violet"
              >
                <input type="radio" name="rail" value={value} checked={rail === value} onChange={() => setRail(value)} className="accent-violet" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {onTachi ? (
        <TachiFunding
          plan={plan}
          durationSec={form.durationSec}
          step={steps.register}
          onRegister={(id, address) => plan && register(plan, id, address, "tachi")}
        />
      ) : (
      <Section n={3} title="Fund it from your wallet" aside="two signatures, then qa-init registers it">
        <div className="flex flex-col">
          <p className="border-b border-line px-4 pb-3 text-sm sm:px-5" role="note">
            <b className={cx("font-medium", net === "mainnet" ? "text-wait" : "text-text")}>
              The money moves on Hedera {NET_INFO[net].label} (chain id {NET_INFO[net].chainId}).
            </b>{" "}
            <span className={net === "mainnet" ? "text-wait" : "text-mute"}>
              {net === "mainnet"
                ? "That is real USDC and HBAR. To try it with play money first, switch to testnet at the top."
                : "That is play money: nothing here costs anything. Switch to mainnet at the top to use real USDC."}
            </span>
          </p>
          <p className="border-b border-line px-4 py-4 text-sm text-mute sm:px-5">
            Your budget goes into an escrow: a program on the Hedera network that holds the money and only lets the agent pay for verified work.
            You need a browser wallet such as MetaMask with USDC for the budget and a little HBAR, Hedera&apos;s own coin, for network fees; the
            wallet shows the exact fee before you sign.
            {net === "testnet" ? " On testnet the budget uses qa-init's test USDC, which has no value; ask the qa-init team for some." : ""}
          </p>
          {!agent ? (
            <p className="border-b border-line px-4 py-3 text-sm text-no sm:px-5" role="alert">
              The escrow address could not be loaded from the qa-init API, so funding is switched off. Reload the page to try again.
            </p>
          ) : null}
          {hasWallet === false ? (
            <p className="border-b border-line px-4 py-3 text-sm text-wait sm:px-5">
              No browser wallet found. Install MetaMask (or another wallet that supports Hedera&apos;s EVM network), then reload this page.
              HashPack is not supported here yet.
            </p>
          ) : null}
          <StepRow n={1} title="Connect your wallet" step={steps.connect} net={net}
            hint={account ? `Connected ${account.evm}${account.id ? `, Hedera account ${account.id}` : ""}.` : `Switches your wallet to Hedera ${NET_INFO[net].label}, chain id ${NET_INFO[net].chainId}.`}
            action={<Button look={steps.connect.state === "done" ? "quiet" : "primary"} onClick={connect} disabled={!hasWallet || !agent || steps.connect.state === "working"}>{steps.connect.state === "done" ? "Connected" : "Connect wallet"}</Button>}
          />
          <StepRow n={2} title={`Allow the escrow to take ${plan ? plan.budgetUsdc.toFixed(2) : "your budget in"} USDC`} step={steps.approve} net={net}
            hint="A permission only: nothing moves yet."
            action={<Button look={steps.approve.state === "done" ? "quiet" : "primary"} onClick={approve} disabled={!formReady || steps.connect.state !== "done" || steps.approve.state === "working" || steps.approve.state === "done"}>{steps.approve.state === "done" ? "Allowed" : "Allow"}</Button>}
          />
          <StepRow n={3} title="Create the campaign in the escrow" step={steps.fund} net={net}
            hint={`Moves ${plan ? plan.budgetUsdc.toFixed(2) : "the"} USDC into the escrow and schedules the automatic refund of what is left.`}
            action={<Button onClick={fund} disabled={!formReady || steps.approve.state !== "done" || !account?.id || steps.fund.state === "working" || steps.fund.state === "done"}>{steps.fund.state === "done" ? "Funded" : `Fund ${plan ? plan.budgetUsdc.toFixed(2) : ""} USDC on ${net}`}</Button>}
          />
          <StepRow n={4} title="Register it with qa-init" step={steps.register} net={net}
            hint="Happens by itself after step 3. qa-init reads the budget and end time from the escrow, not from this form."
            action={
              steps.register.state === "failed" && funded && plan ? (
                <Button look="quiet" onClick={() => register(plan, funded.chainCampaignId, funded.developerAccountId)}>Try again</Button>
              ) : null
            }
          />
        </div>
      </Section>
      )}

      {!formReady && touched ? <p className="text-sm text-wait" role="alert">Fix the highlighted fields above to enable funding.</p> : null}

      {onTachi ? null : (
        <ManualRegister
          net={net}
          plan={plan}
          value={manual}
          onChange={setManual}
          step={steps.register}
          onRegister={(id, acct) => plan && register(plan, id, acct)}
        />
      )}
    </form>
  );
}

function Section({ n, title, aside, children }: { n: number; title: string; aside?: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-panel" aria-labelledby={`section-${n}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
        <h2 id={`section-${n}`} className="flex items-center gap-2 text-sm font-medium">
          <span className="grid size-6 place-items-center rounded-full border border-line font-mono text-xs text-mute">{n}</span>
          {title}
        </h2>
        {aside ? <span className="text-[13px] text-dim">{aside}</span> : null}
      </header>
      <div className={n === 3 ? "pt-4" : "px-4 py-4 sm:px-5"}>{children}</div>
    </section>
  );
}

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] text-mute">
        {label}
      </label>
      {children(id)}
      {error ? <span className="text-[13px] text-no">{error}</span> : hint ? <span className="text-[13px] text-dim">{hint}</span> : null}
    </div>
  );
}

function ManualRegister({
  net,
  plan,
  value,
  onChange,
  step,
  onRegister,
}: {
  net: Net;
  plan: CampaignPlan | undefined;
  value: { chainCampaignId: string; developerAccountId: string };
  onChange: (v: { chainCampaignId: string; developerAccountId: string }) => void;
  step: Step;
  onRegister: (chainCampaignId: number, developerAccountId: string) => void;
}) {
  const id = Number(value.chainCampaignId);
  const ok = Number.isInteger(id) && id > 0 && /^0\.0\.\d+$/.test(value.developerAccountId.trim());
  return (
    <details className="rounded-xl border border-line bg-panel" open={value.chainCampaignId !== "" || undefined}>
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium sm:px-5">Already funded the escrow another way?</summary>
      <div className="flex flex-col gap-4 border-t border-line px-4 py-4 sm:px-5">
        <p className="text-sm text-mute">
          If you funded the escrow with a script, or the page closed before step 4, enter the campaign number from the escrow and the Hedera
          account that paid. qa-init checks both against the escrow on {net} before it registers anything.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Escrow campaign number">
            {(fid) => <input id={fid} name="chainCampaignId" inputMode="numeric" autoComplete="off" value={value.chainCampaignId} onChange={(e) => onChange({ ...value, chainCampaignId: e.target.value.trim() })} className={cx(INPUT, "font-mono")} placeholder="for example 18" />}
          </Field>
          <Field label="Hedera account that funded it">
            {(fid) => <input id={fid} name="developerAccountId" autoComplete="off" spellCheck={false} value={value.developerAccountId} onChange={(e) => onChange({ ...value, developerAccountId: e.target.value })} className={cx(INPUT, "font-mono")} placeholder="0.0.1234567" />}
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => onRegister(id, value.developerAccountId.trim())} disabled={!ok || !plan || step.state === "working"}>
            {step.state === "working" ? "Registering" : "Register this campaign"}
          </Button>
          {!plan ? <span className="text-[13px] text-dim">Fill in your app and payouts above first; they are sent with the registration.</span> : null}
        </div>
        {step.state === "failed" ? (
          <p className="text-sm text-no" role="alert">
            {step.note}
          </p>
        ) : null}
      </div>
    </details>
  );
}

/** The Tachi rail: no browser wallet yet, so the developer funds from the command line and registers here. */
function TachiFunding({
  plan,
  durationSec,
  step,
  onRegister,
}: {
  plan: CampaignPlan | undefined;
  durationSec: number;
  step: Step;
  onRegister: (chainCampaignId: number, developerAddress: string) => void;
}) {
  const [address, setAddress] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const id = Number(campaignId);
  const idOk = campaignId !== "" && Number.isInteger(id) && id > 0;
  const addressOk = isEvmAddress(address);
  return (
    <Section n={3} title="Fund it from the command line" aside="test USDC on Tachi Signet, then qa-init registers it">
      <div className="flex flex-col gap-4 px-4 pb-4 sm:px-5">
        <p className="text-sm text-mute">
          Tachi runs on Bitcoin and signs with Bitcoin keys, so there is no browser wallet for it yet. Run this from a checkout of qa-init: it
          moves the budget in test USDC, which has no value, into the Tachi escrow and prints the campaign id.
        </p>
        {plan ? (
          <CommandBlock command={tachiFundCommand(plan.budgetUsdc, durationSec)} />
        ) : (
          <p className="text-[13px] text-wait">Fill in your app and payouts above first; the command carries your budget.</p>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Your Tachi EVM address" error={address.trim() && !addressOk ? "0x followed by 40 hex characters." : undefined}>
            {(fid) => <input id={fid} name="tachiAddress" autoComplete="off" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)} className={cx(INPUT, "font-mono")} placeholder="0x..." />}
          </Field>
          <Field label="Campaign id the command printed" error={campaignId && !idOk ? "A whole number, for example 3." : undefined}>
            {(fid) => <input id={fid} name="chainCampaignId" inputMode="numeric" autoComplete="off" value={campaignId} onChange={(e) => setCampaignId(e.target.value.trim())} className={cx(INPUT, "font-mono")} placeholder="for example 3" />}
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => onRegister(id, address.trim())} disabled={!plan || !idOk || !addressOk || step.state === "working"}>
            {step.state === "working" ? "Registering" : "Register with qa-init"}
          </Button>
          <span className="text-[13px] text-dim">qa-init checks the campaign against the Tachi escrow before it registers anything.</span>
        </div>
        {step.state === "failed" ? (
          <p className="text-sm text-no" role="alert">
            {step.note}
          </p>
        ) : null}
      </div>
    </Section>
  );
}

function KeyScreen({ campaign, net, onOpen }: { campaign: RegisteredCampaign; net: Net; onOpen: () => void }) {
  const [copied, setCopied] = useState(false);
  const open = () => {
    // Keep the key for this tab so the campaign page can use it straight away.
    sessionStorage.setItem(`qa-init:dev-key:${campaign.id}`, campaign.devToken);
    onOpen();
  };
  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-xl border border-violet/30 bg-violet/5 px-4 py-5 sm:px-5" aria-labelledby="key-h">
        <h2 id="key-h" className="text-lg font-medium">
          Save your developer key now. It is shown only once.
        </h2>
        <code className="rounded-lg border border-line bg-bg px-3 py-2.5 font-mono text-sm break-all">{campaign.devToken}</code>
        <div className="flex flex-wrap gap-3">
          <Button
            look="quiet"
            onClick={() =>
              navigator.clipboard.writeText(campaign.devToken).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
          >
            {copied ? "Copied" : "Copy the key"}
          </Button>
          <Button onClick={open}>Open your campaign</Button>
        </div>
        <p className="text-[13px] text-mute">
          You need this key to decide on reports the agent cannot settle. qa-init keeps only a scrambled copy (a hash), so nobody can show it
          to you again. Store it in a password manager.
        </p>
      </section>
      <section className="flex flex-col gap-2 rounded-xl border border-line bg-panel px-4 py-4 text-sm sm:px-5">
        <h2 className="font-medium">What happens next</h2>
        <p className="text-mute">
          Your campaign runs until it ends with {campaign.budgetUsdc.toFixed(2)} USDC in the escrow. Share{" "}
          <span className="font-mono text-text">{campaign.appUrl}/tester</span> with testers; their reports appear on your campaign page and the
          agent checks each one in about a minute.
        </p>
        <p className="text-mute">
          Point the qa-init package in your app at this campaign on {net}; the API address below is the {net} one:
        </p>
        <code className="rounded-lg border border-line bg-bg px-3 py-2.5 font-mono text-[13px] break-all">
          {`init({ apiUrl: '${apiBase(net)}', campaignId: '${campaign.id}' })`}
        </code>
        <ButtonLink look="quiet" className="self-start" href={withNet("/test", net)}>
          See what testers see
        </ButtonLink>
      </section>
    </div>
  );
}
