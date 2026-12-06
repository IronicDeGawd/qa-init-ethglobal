// Settlement rails: where a campaign's money lives. `hedera` (USDC on Hedera, the default) or, on testnet only,
// `tachi` (test USDC on Bitcoin through Tachi Signet). A rail is not a network: the testnet/mainnet switch is
// unchanged. Every field here is optional in the API, so anything without a rail reads as Hedera.
// No React and no `@/` imports, so it runs under `node --test`.
import { hashscanUrl, type Net } from "./network.ts";

export type Rail = "hedera" | "tachi";

export type TachiRailInfo = {
  id: "tachi";
  network?: string;
  chainId?: number;
  /** The TachiCampaignEscrow address (0x...). */
  escrow?: string;
  token?: string;
  explorer?: string;
  agentEvm?: string;
};
export type RailInfo = { id: "hedera" } | TachiRailInfo | { id: string };

export const TACHI_EXPLORER = "https://signet.tachibtcscan.com";

/** The rail of a campaign, report or ledger entry. Missing or unknown means Hedera. */
export function railOf(x: { rail?: unknown } | null | undefined): Rail {
  return x?.rail === "tachi" ? "tachi" : "hedera";
}

/** The Tachi rail from `GET /api/agent`, or null when the API does not list it (always null on mainnet). */
export function tachiRail(agent: { rails?: readonly RailInfo[] } | null | undefined, net?: Net): TachiRailInfo | null {
  if (net === "mainnet") return null;
  const r = agent?.rails?.find((x) => x?.id === "tachi");
  return r ? (r as TachiRailInfo) : null;
}

/** A Tachi transaction id: 64 hex characters, optionally 0x-prefixed. Hedera ids look like 0.0.1@123.456. */
export const isTachiTxId = (txId: string) => /^(0x)?[0-9a-f]{64}$/i.test(txId.trim());

/**
 * The explorer page for a transaction. A Tachi id goes to the Tachi Signet explorer, anything else to HashScan.
 * `rail` overrides the guess by shape: a Hedera wallet's EVM hash is also 0x + 64 hex, so callers that know the
 * money is on Hedera pass "hedera".
 */
export function txUrl(net: Net, txId: string, rail?: Rail): string {
  const id = txId.trim();
  if (rail === "tachi" || (rail === undefined && isTachiTxId(id))) return `${TACHI_EXPLORER}/tx/${id.replace(/^0x/i, "")}`;
  const m = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(id);
  return hashscanUrl(net, "transaction", m ? `${m[1]}-${m[2]}-${m[3]}` : id);
}

/** What to call the explorer `txUrl` opens, for link text. */
export function txExplorerName(txId: string, rail?: Rail): string {
  return rail === "tachi" || (rail === undefined && isTachiTxId(txId)) ? "Tachi explorer" : "HashScan";
}

/** An address page on the Tachi explorer, from the rail's own explorer when it names one. */
export function tachiAddressUrl(info: TachiRailInfo | null | undefined, address: string): string {
  const base = (info?.explorer || TACHI_EXPLORER).replace(/\/$/, "");
  return `${base}/address/${encodeURIComponent(address.trim())}`;
}

export const RAIL_LABEL: Record<Rail, string> = {
  hedera: "Paid on Hedera",
  tachi: "Paid on Bitcoin · Tachi Signet",
};

/**
 * Whether to show the rail tag. Never when the API sent no rail (so today's screens stay as they are), never for
 * Hedera on mainnet (the only rail there), and always for Tachi.
 */
export function showRailTag(net: Net, x: { rail?: unknown } | null | undefined): boolean {
  if (x?.rail === "tachi") return true;
  return x?.rail === "hedera" && net === "testnet";
}

/** The developer's funding command for a Tachi campaign. */
export function tachiFundCommand(budgetUsdc: number, durationSec = 24 * 3600): string {
  const hours = Math.round((durationSec / 3600) * 100) / 100;
  return `node packages/tachi/bin/qa-init-tachi.mjs fund --role developer --usdc ${budgetUsdc} --hours ${hours} --yes`;
}

export const TACHI_STAKE_COMMAND = "node packages/tachi/bin/qa-init-tachi.mjs stake --role tester --yes";

/** What a tester still needs before a session on a Tachi campaign, in one sentence, or null when nothing. */
export function tachiTesterHint(tester: { tachiAddress?: string | null; tachiBonded?: boolean } | null | undefined): string | null {
  if (!tester) return "Register as a tester, then save your Tachi address and stake the bond on Tachi to test here.";
  if (!tester.tachiAddress) return "Save your Tachi address in your profile above before starting a session here.";
  if (!tester.tachiBonded) return "Stake your bond on Tachi (command in your profile above) before starting a session here.";
  return null;
}
