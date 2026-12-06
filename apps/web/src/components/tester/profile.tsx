"use client";
// The registered tester: id and key on this device, earnings, the bond read on-chain from the escrow, and staking it.
import { useEffect, useId, useState, type FormEvent } from "react";
import { Button, Card, HashScanLink, Mono, MONO_LABEL, Stat } from "@/components/ui";
import { idle, StepRow, type Step } from "@/components/campaign/step-row";
import { accountIdFor, connectWallet, getWallet, readCall, sendAndWait, walletErrorText } from "@/components/campaign/wallet";
import {
  BOND_GAS,
  encodeAllowance,
  encodeApprove,
  encodeBalanceOf,
  encodeStakeBond,
  longZeroAddress,
  stakeAccountProblem,
  toMicroUsdc,
} from "@/lib/developer-api";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import {
  bondStatus,
  fmtUsdc,
  getAgent,
  getTester,
  isEvmAddress,
  lookupEvmAddress,
  readBondUsdc,
  saveTachiAddress,
  type AgentInfo,
  type TesterProfile,
} from "@/lib/public-api";
import { hashscanUrl, NET_INFO, type Net } from "@/lib/network";
import { TACHI_STAKE_COMMAND, tachiRail } from "@/lib/rail";
import type { SavedTester } from "@/lib/tester-store";
import { CommandBlock } from "./command-block";
import { CopyButton } from "./copy-button";

type Bond = { usdc: number; onChain: true } | { usdc: number; onChain: false; why: string };
type ProfileData = { profile: TesterProfile; agent: AgentInfo; bond: Bond };

async function loadProfile(network: Net, saved: SavedTester): Promise<ProfileData> {
  const [profile, agent] = await Promise.all([getTester(network, saved.id), getAgent(network)]);
  let bond: Bond;
  try {
    const evm = saved.evmAddress ?? (await lookupEvmAddress(network, profile.hederaAccountId));
    bond = { usdc: await readBondUsdc(network, agent.escrowContractId, evm), onChain: true };
  } catch (e) {
    bond = { usdc: profile.bondUsdc, onChain: false, why: e instanceof Error ? e.message : String(e) };
  }
  return { profile, agent, bond };
}

export function TesterProfilePanel({ network, saved, onForget }: { network: Net; saved: SavedTester; onForget: () => void }) {
  const data = useLive(() => loadProfile(network, saved), `${network}:${saved.id}`);

  const forget = (
    <Button look="quiet" onClick={onForget}>
      Forget on this device
    </Button>
  );

  if (data.state === "loading")
    return (
      <Card title="Your tester profile">
        <Loading>Loading your profile and reading your bond from the escrow on {network}.</Loading>
      </Card>
    );
  if (data.state === "error")
    return (
      <Card title="Your tester profile">
        {data.status === 404 ? (
          <div className="flex flex-col gap-3 px-4 py-5 text-sm text-mute sm:flex-row sm:items-center sm:justify-between">
            <p>
              The {network} API has no tester <Mono className="text-text">{saved.id}</Mono>. It may have been registered on the other
              network. Forget it here and register again, or switch networks above.
            </p>
            {forget}
          </div>
        ) : (
          <ApiDown what="your tester profile" network={network} error={data.error} status={data.status} onRetry={data.reload} />
        )}
      </Card>
    );

  const { profile, agent, bond } = data.data;
  const status = bondStatus(bond.usdc, agent.fees);

  return (
    <Card title="Your tester profile" aside={`saved in this browser for ${network}`}>
      <div className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2 lg:grid-cols-4 [&>*]:bg-panel">
        <Stat label="Tester id" value={<span className="text-base break-all">{profile.id}</span>} note={saved.key ? "key saved on this device" : "no key on this device"} />
        <Stat label="Earned" value={fmtUsdc(profile.earnedUsdc)} note="paid to your account so far" />
        <Stat
          label="Bond"
          value={fmtUsdc(bond.usdc)}
          tone={status.canTest ? "ok" : "wait"}
          note={bond.onChain ? `read from the escrow, of ${fmtUsdc(agent.fees.bondUsdc)} to stake` : "from the API; the on-chain read failed"}
        />
        <Stat label="Account" value={<span className="text-base">{profile.hederaAccountId}</span>} note={<HashScanLink network={network} kind="account" id={profile.hederaAccountId}>View on HashScan</HashScanLink>} />
      </div>

      <div className="flex flex-col gap-3 border-t border-line px-4 py-4 text-sm">
        <p className={status.canTest ? "text-ok" : "text-wait"}>{status.sentence}</p>
        {!bond.onChain ? <p className="text-[13px] text-dim">The bond could not be read on-chain ({bond.why}), so this is the API&apos;s copy.</p> : null}
        {!status.canTest ? <StakeBond network={network} agent={agent} testerAccountId={profile.hederaAccountId} onStaked={data.reload} /> : null}
        {!saved.key ? (
          <p className="text-wait">
            Sessions need your tester key, and this device does not have it. If you saved it when you registered, add it with &quot;Use a
            tester id you already have&quot; after forgetting this one.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <CopyButton value={profile.id} label="Copy tester id" />
          {saved.key ? <CopyButton value={saved.key} label="Copy tester key" /> : null}
          {forget}
        </div>
      </div>
      {tachiRail(agent, network) ? <TachiTester network={network} saved={saved} profile={profile} onSaved={data.reload} /> : null}
    </Card>
  );
}

/** The Tachi rail on testnet: the tester's Tachi address, whether they are bonded there, and the stake command. */
function TachiTester({ network, saved, profile, onSaved }: { network: Net; saved: SavedTester; profile: TesterProfile; onSaved: () => void }) {
  const [address, setAddress] = useState(profile.tachiAddress ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const inputId = useId();
  const unchanged = address.trim().toLowerCase() === (profile.tachiAddress ?? "").toLowerCase();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (!isEvmAddress(address)) return setError("That does not look like an EVM address. It is 0x followed by 40 hex characters.");
    if (!saved.key) return setError("Saving the address needs your tester key, and this device does not have it.");
    setBusy(true);
    try {
      await saveTachiAddress(network, saved.id, saved.key, address);
      setDone(true);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section id="tachi" aria-labelledby="tachi-h" className="scroll-mt-20 flex flex-col gap-3 border-t border-line px-4 py-4 text-sm">
      <h3 id="tachi-h" className={`${MONO_LABEL} text-text`}>
        Bitcoin · Tachi Signet
      </h3>
      <p className="text-mute">
        Some testnet campaigns pay test USDC on Bitcoin through Tachi Signet instead of Hedera. Tachi signs with Bitcoin keys, so there is
        no browser wallet yet: save your Tachi address here and stake the bond there from the command line.
      </p>
      <form onSubmit={submit} className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-[13px] text-mute">
          Your Tachi EVM address
        </label>
        <span className="flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            name="tachiAddress"
            className="min-h-10 w-full min-w-0 rounded-lg border border-line bg-bg px-3 py-2 font-mono text-sm text-text placeholder:text-dim"
            autoComplete="off"
            spellCheck={false}
            placeholder="0x..."
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <Button type="submit" look="quiet" disabled={busy || !address.trim() || unchanged} className="shrink-0">
            {busy ? "Saving" : "Save address"}
          </Button>
        </span>
      </form>
      {error ? (
        <p role="alert" className="rounded-lg border border-no/30 bg-no/5 px-3 py-2 font-mono text-[13px] text-no">
          {error}
        </p>
      ) : done ? (
        <p role="status" className="text-ok">
          Saved.
        </p>
      ) : null}
      <p className={profile.tachiBonded ? "text-ok" : "text-wait"}>
        {!profile.tachiAddress
          ? "Not bonded on Tachi: save your address first."
          : profile.tachiBonded
            ? "Bonded on Tachi. You can start sessions on Tachi campaigns."
            : "Not bonded on Tachi yet. Run the stake command below, then reload this page."}
      </p>
      <CommandBlock command={TACHI_STAKE_COMMAND} />
    </section>
  );
}

/** Stake the bond from a browser wallet: connect (on the tester's own account), allow the escrow, stake. */
function StakeBond({ network, agent, testerAccountId, onStaked }: { network: Net; agent: AgentInfo; testerAccountId: string; onStaked: () => void }) {
  const [hasWallet, setHasWallet] = useState<boolean | null>(null);
  const [evm, setEvm] = useState<string | null>(null);
  const [steps, setSteps] = useState<Record<"connect" | "approve" | "stake", Step>>({ connect: idle, approve: idle, stake: idle });
  const setStep = (k: keyof typeof steps, s: Step) => setSteps((all) => ({ ...all, [k]: s }));
  const amount = toMicroUsdc(agent.fees.bondUsdc);
  const bondText = fmtUsdc(agent.fees.bondUsdc);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasWallet(getWallet() !== null);
  }, []);

  const connect = async () => {
    const w = getWallet();
    if (!w) return;
    setStep("connect", { state: "working", note: "Waiting for your wallet." });
    try {
      const address = await connectWallet(w, network);
      const problem = stakeAccountProblem(await accountIdFor(network, address), testerAccountId);
      setEvm(problem ? null : address);
      setStep("connect", problem ? { state: "failed", note: problem } : { state: "done" });
    } catch (e) {
      setStep("connect", { state: "failed", note: walletErrorText(e) });
    }
  };

  const approve = async () => {
    const w = getWallet();
    if (!w || !evm) return;
    const token = longZeroAddress(agent.usdcTokenId);
    const escrow = longZeroAddress(agent.escrowContractId);
    setStep("approve", { state: "working", note: "Checking your USDC balance." });
    try {
      const balance = await readCall(w, token, encodeBalanceOf(evm));
      if (balance < amount) {
        setStep("approve", { state: "failed", note: `Your wallet holds ${(Number(balance) / 1e6).toFixed(2)} USDC; the bond needs ${agent.fees.bondUsdc.toFixed(2)}.` });
        return;
      }
      if ((await readCall(w, token, encodeAllowance(evm, escrow))) >= amount) {
        setStep("approve", { state: "done", note: "The escrow is already allowed to take this amount." });
        return;
      }
      setStep("approve", { state: "working", note: "Confirm in your wallet, then wait a few seconds for Hedera." });
      const { hash } = await sendAndWait(w, evm, token, encodeApprove(escrow, amount), BOND_GAS);
      setStep("approve", { state: "done", tx: hash });
    } catch (e) {
      setStep("approve", { state: "failed", note: e instanceof Error && !("code" in e) ? e.message : walletErrorText(e) });
    }
  };

  const stake = async () => {
    const w = getWallet();
    if (!w || !evm) return;
    setStep("stake", { state: "working", note: "Confirm in your wallet, then wait a few seconds for Hedera." });
    try {
      const { hash } = await sendAndWait(w, evm, longZeroAddress(agent.escrowContractId), encodeStakeBond(amount), BOND_GAS);
      setStep("stake", { state: "done", tx: hash, note: `The escrow holds your ${bondText} bond. Reading it back now.` });
      onStaked();
    } catch (e) {
      setStep("stake", { state: "failed", note: e instanceof Error && !("code" in e) ? e.message : walletErrorText(e) });
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-raise">
      <p className="border-b border-line px-4 py-3 text-mute sm:px-5">
        <b className="font-medium text-text">Stake the {bondText} bond from your wallet.</b> You need a browser wallet such as MetaMask on
        account <span className="font-mono text-text">{testerAccountId}</span>, with {bondText} and a little HBAR for network fees; the wallet
        shows the exact fee before you sign.
        {network === "testnet" ? " On testnet the bond uses qa-init's test USDC, which has no value; ask the qa-init team for some." : " On mainnet this is real USDC."}
      </p>
      {hasWallet === false ? (
        <p className="border-b border-line px-4 py-3 text-wait sm:px-5">
          No browser wallet found. Install MetaMask (or another wallet that supports Hedera&apos;s EVM network), then reload this page, or
          use the manual steps below. HashPack is not supported here yet.
        </p>
      ) : null}
      <StepRow n={1} title="Connect your wallet" step={steps.connect} net={network}
        hint={evm ? `Connected ${evm}, Hedera account ${testerAccountId}.` : `Switches your wallet to Hedera ${NET_INFO[network].label}, chain id ${NET_INFO[network].chainId}.`}
        action={<Button look={steps.connect.state === "done" ? "quiet" : "primary"} onClick={connect} disabled={!hasWallet || steps.connect.state === "working"}>{steps.connect.state === "done" ? "Connected" : "Connect wallet"}</Button>}
      />
      <StepRow n={2} title={`Allow the escrow to take ${bondText}`} step={steps.approve} net={network}
        hint="A permission only: nothing moves yet."
        action={<Button look={steps.approve.state === "done" ? "quiet" : "primary"} onClick={approve} disabled={steps.connect.state !== "done" || steps.approve.state === "working" || steps.approve.state === "done"}>{steps.approve.state === "done" ? "Allowed" : "Allow"}</Button>}
      />
      <StepRow n={3} title="Stake the bond in the escrow" step={steps.stake} net={network}
        hint={`Moves ${bondText} into the escrow as your bond. Withdraw what is left at any time.`}
        action={<Button onClick={stake} disabled={steps.approve.state !== "done" || steps.stake.state === "working" || steps.stake.state === "done"}>{steps.stake.state === "done" ? "Staked" : `Stake ${bondText}`}</Button>}
      />
      <details className="border-t border-line px-4 py-3 text-mute sm:px-5">
        <summary className="cursor-pointer text-violet">Stake another way</summary>
        <div className="pt-2">
          <StakeHelp network={network} agent={agent} />
        </div>
      </details>
    </div>
  );
}

function StakeHelp({ network, agent }: { network: Net; agent: AgentInfo }) {
  const micro = Math.round(agent.fees.bondUsdc * 1e6);
  return (
    <div className="text-mute">
      <p>From any Hedera wallet that can call contracts, in two calls:</p>
      <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5">
        <li>
          Allow the escrow <HashScanLink network={network} kind="contract" id={agent.escrowContractId} /> to spend{" "}
          {fmtUsdc(agent.fees.bondUsdc)} of USDC (token{" "}
          <a className="text-violet underline-offset-2 hover:underline" href={hashscanUrl(network, "token", agent.usdcTokenId)} target="_blank" rel="noreferrer">
            {agent.usdcTokenId}
          </a>
          ).
        </li>
        <li>
          Call <Mono className="text-text">stakeBond({micro})</Mono> on the escrow. The number is {fmtUsdc(agent.fees.bondUsdc)} in
          millionths.
        </li>
      </ol>
      <p className="mt-2">The bond stays yours: withdraw what is left at any time with withdrawBond.</p>
    </div>
  );
}
