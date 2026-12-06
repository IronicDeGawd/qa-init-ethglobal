"use client";
// The registered tester: id and key on this device, earnings, and the bond read on-chain from the escrow.
import { Button, Card, HashScanLink, Mono, Stat } from "@/components/ui";
import { ApiDown, Loading, useLive } from "@/components/books/live";
import {
  bondStatus,
  fmtUsdc,
  getAgent,
  getTester,
  lookupEvmAddress,
  readBondUsdc,
  type AgentInfo,
  type TesterProfile,
} from "@/lib/public-api";
import { hashscanUrl, type Net } from "@/lib/network";
import type { SavedTester } from "@/lib/tester-store";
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
        {!status.canTest ? <StakeHelp network={network} agent={agent} /> : null}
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
    </Card>
  );
}

function StakeHelp({ network, agent }: { network: Net; agent: AgentInfo }) {
  const micro = Math.round(agent.fees.bondUsdc * 1e6);
  return (
    <div className="rounded-lg border border-line bg-raise px-4 py-3 text-mute">
      <p>
        <b className="font-medium text-text">Staking from this page is not wired yet.</b> Until it is, stake from your Hedera wallet in
        two contract calls:
      </p>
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
