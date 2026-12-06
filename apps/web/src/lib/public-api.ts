// Public data for the landing page, the agent books and the tester home: API calls, mirror-node reads, and the
// plain-language reading of ledger entries. No React and no `@/` imports, so it runs under `node --test`.
// The network itself (type, API hosts, mirror node, HashScan) lives in ./network.ts.
import { apiBase, hashscanUrl, mirrorApi, type Net } from "./network.ts";
import { isPrivateAddress } from "./developer-api.ts";
import type { Rail, RailInfo } from "./rail.ts";

// ---------------------------------------------------------------- shapes (as the live API returns them)

export type LedgerKind = "FEE" | "PAYOUT" | "SLASH" | "REFUND" | "LLM_COST" | "GAS_COST" | "COMPUTE_COST" | "INPUT_COST";
export type LedgerEntry = { at: string; kind: LedgerKind; amountUsd: number; txId?: string; hcsSeq?: number; note?: string; rail?: Rail };
export type AgentPnl = {
  revenueUsd: number;
  costsUsd: number;
  profitUsd: number;
  paidToTestersUsd: number;
  reportsVerified: number;
  byKind: Partial<Record<LedgerKind, { kind: LedgerKind; usd: number; n: number }>>;
};
export type AgentInfo = {
  network: Net;
  escrowContractId: string;
  usdcTokenId: string;
  verdictsTopicId: string;
  ledgerTopicId: string;
  agentProfileTopicId?: string;
  uaid?: string;
  links?: Record<string, string>;
  fees: { payoutFeeRate: number; reportFeeUsdc: number; bondUsdc: number; slashUsdc: number };
  /** Settlement rails this network offers. Missing means Hedera only. */
  rails?: RailInfo[];
};
export type Campaign = {
  id: string;
  appUrl: string;
  status: "DRAFT" | "FUNDED" | "ENDED";
  budgetUsdc: number;
  spentUsdc: number;
  payouts: { session: number; bug: { low: number; medium: number; high: number } };
  endsAt: string;
  chainCampaignId: number;
  rail?: Rail;
};
export type TesterProfile = {
  id: string;
  hederaAccountId: string;
  github?: string | null;
  bondUsdc: number;
  earnedUsdc: number;
  /** The tester's Tachi EVM address, when the network has the Tachi rail and they saved one. */
  tachiAddress?: string | null;
  tachiBonded?: boolean;
};

// ---------------------------------------------------------------- fetching

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** JSON request with a timeout. Network failures become status 0 so the UI can say "could not reach". */
export async function requestJson<T>(url: string, init?: RequestInit, timeoutMs = 12_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  } catch {
    throw new ApiError("could not reach the server", 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((body && typeof body.error === "string" && body.error) || `request failed (${res.status})`, res.status);
  return body as T;
}

const api = <T>(network: Net, path: string, init?: RequestInit) => requestJson<T>(`${apiBase(network)}${path}`, init);

export const getAgent = (n: Net) => api<AgentInfo>(n, "/api/agent");
export const getPnl = (n: Net) => api<AgentPnl>(n, "/api/agent/pnl");
export const getLedger = (n: Net) => api<LedgerEntry[]>(n, "/api/ledger");
export const getCampaigns = (n: Net) => api<Campaign[]>(n, "/api/campaigns");
export const getTester = (n: Net, id: string) => api<TesterProfile>(n, `/api/testers/${encodeURIComponent(id)}`);
export const registerTester = (n: Net, hederaAccountId: string, evmAddress: string) =>
  api<{ id: string; testerKey?: string }>(n, "/api/testers", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ hederaAccountId, evmAddress }),
  });
export const saveTachiAddress = (n: Net, id: string, testerKey: string, tachiAddress: string) =>
  api<TesterProfile>(n, `/api/testers/${encodeURIComponent(id)}/tachi-address`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ testerKey, tachiAddress: tachiAddress.trim() }),
  });

/** The EVM address the escrow sees for a Hedera account, from the public mirror node. */
export async function lookupEvmAddress(network: Net, accountId: string): Promise<string> {
  try {
    const a = await requestJson<{ evm_address?: string }>(`${mirrorApi(network)}/accounts/${encodeURIComponent(accountId)}?transactions=false`);
    if (!a.evm_address) throw new ApiError("the mirror node has no EVM address for this account", 404);
    return a.evm_address.toLowerCase();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) throw new ApiError(`account ${accountId} was not found on ${network}`, 404);
    throw e;
  }
}

const BONDS_SELECTOR = "0xfe10d774"; // bonds(address)

/** Call data for `CampaignEscrow.bonds(address)`. */
export function bondsCallData(evmAddress: string): string {
  if (!isEvmAddress(evmAddress)) throw new Error("not an EVM address");
  return BONDS_SELECTOR + evmAddress.slice(2).toLowerCase().padStart(64, "0");
}

/** The tester's bond held by the escrow, in USDC, read on-chain through the mirror node. */
export async function readBondUsdc(network: Net, escrowContractId: string, evmAddress: string): Promise<number> {
  const c = await requestJson<{ evm_address: string }>(`${mirrorApi(network)}/contracts/${encodeURIComponent(escrowContractId)}`);
  const r = await requestJson<{ result: string }>(`${mirrorApi(network)}/contracts/call`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to: c.evm_address, data: bondsCallData(evmAddress), block: "latest" }),
  });
  return microToUsdc(r.result);
}

export function microToUsdc(hex: string): number {
  if (!/^0x[0-9a-f]*$/i.test(hex)) throw new Error("bad contract result");
  return hex === "0x" ? 0 : Number(BigInt(hex)) / 1e6;
}

/** The agent's Hedera account, read from its HCS-14 id (`...;nativeId=hedera:mainnet:0.0.123`). */
export function agentAccountFromUaid(uaid?: string): string | null {
  const m = /nativeId=hedera:[a-z]+:(0\.0\.\d+)/.exec(uaid ?? "");
  return m ? m[1] : null;
}

export type BondStatus = { canTest: boolean; sentence: string };

/**
 * What the on-chain bond means for the tester. Mirrors `CampaignEscrow.hasBond`: a session or report needs at least
 * one slash's worth (0.10 USDC) in the bond.
 */
export function bondStatus(bondUsdc: number, fees: { bondUsdc: number; slashUsdc: number }): BondStatus {
  const slashesLeft = Math.floor((bondUsdc + 1e-9) / fees.slashUsdc);
  if (bondUsdc <= 0)
    return { canTest: false, sentence: `No bond yet. Sessions are refused until you stake the ${fmtUsdc(fees.bondUsdc)} bond.` };
  if (slashesLeft < 1)
    return { canTest: false, sentence: `Your bond is ${fmtUsdc(bondUsdc)}, below the ${fmtUsdc(fees.slashUsdc)} a session needs. Top it up to keep testing.` };
  return {
    canTest: true,
    sentence: `Your bond is ${fmtUsdc(bondUsdc)}. You can start sessions; it covers ${slashesLeft} ${slashesLeft === 1 ? "report" : "reports"} the agent cannot reproduce.`,
  };
}

// ---------------------------------------------------------------- validation

export const isHederaAccountId = (s: string) => /^0\.0\.\d{1,12}$/.test(s.trim());
export const isEvmAddress = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s.trim());

// ---------------------------------------------------------------- formatting

/** Dollars with cents. Amounts under one cent but not zero show as "<$0.01" rather than a misleading $0.00. */
export function fmtUsd(n: number, opts: { sign?: boolean } = {}): string {
  const abs = Math.abs(n);
  const sign = opts.sign ? (n > 0 ? "+" : n < 0 ? "-" : "") : n < 0 ? "-" : "";
  if (abs > 0 && abs < 0.005) return `${sign}<$0.01`;
  return `${sign}$${abs.toFixed(2)}`;
}

export const fmtUsdc = (n: number) => `${n.toFixed(2)} USDC`;

/** HashScan link for a Hedera transaction id such as `0.0.123@1796474031.394861201`. */
export function hashscanTxUrl(network: Net, txId: string): string {
  const m = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(txId.trim());
  return hashscanUrl(network, "transaction", m ? `${m[1]}-${m[2]}-${m[3]}` : txId);
}

/** "41 min", "22 h", "3 days"; "ended" once past. */
export function timeLeft(endsAt: string, now = Date.now()): string {
  const ms = new Date(endsAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return "ended";
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} days`;
}

const KNOWN_APPS: Record<string, string> = { shop: "Demo shop", notes: "Notes demo" };

/** A readable name for a campaign's app: known demo apps by name, everything else by host. */
export function appLabel(appUrl: string): { name: string; host: string } {
  try {
    const u = new URL(appUrl);
    const first = u.hostname.split(".")[0];
    return { name: KNOWN_APPS[first] ?? u.hostname, host: u.host };
  } catch {
    return { name: appUrl, host: appUrl };
  }
}

/**
 * True for addresses only the machine that ran them can open: localhost, loopback, private and link-local addresses.
 * The API's own end-to-end test runs use a local shop at http://127.0.0.1:4173.
 */
export function isLocalUrl(appUrl: string): boolean {
  try {
    const h = new URL(appUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || isPrivateAddress(h);
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------- campaigns

const MIN_BUDGET_LEFT = 0.05; // the API refuses new sessions below 0.05 USDC left on-chain

export const budgetLeft = (c: Campaign) => Math.max(0, Math.round((c.budgetUsdc - c.spentUsdc) * 1e6) / 1e6);

/** Campaigns a tester could start a session in right now, soonest-ending first. */
export function openCampaigns(campaigns: readonly Campaign[], now = Date.now()): Campaign[] {
  return campaigns
    .filter((c) => c.status === "FUNDED" && new Date(c.endsAt).getTime() > now && budgetLeft(c) >= MIN_BUDGET_LEFT && !isLocalUrl(c.appUrl))
    .sort((a, b) => new Date(a.endsAt).getTime() - new Date(b.endsAt).getTime());
}

/** The URL of the private tester route the package adds to an app. */
export const testerRouteUrl = (appUrl: string) => `${appUrl.replace(/\/$/, "")}/tester`;

/** True while every campaign on record is the team's own on-chain campaign #1, so revenue came only from it. */
export function onlyTeamDemoCampaign(campaigns: readonly Campaign[]): boolean {
  return campaigns.length > 0 && campaigns.every((c) => c.chainCampaignId === 1);
}

// ---------------------------------------------------------------- the books

export type KindGroup = "revenue" | "cost" | "passthrough";

export const KIND_INFO: Record<LedgerKind, { label: string; group: KindGroup; explain: string }> = {
  FEE: { label: "Fees", group: "revenue", explain: "0.05 USDC per report checked, plus 10% on top of every payout to a tester" },
  SLASH: { label: "Slashed bonds", group: "revenue", explain: "0.10 USDC taken from a tester's bond when a report could not be reproduced" },
  LLM_COST: { label: "Model calls", group: "cost", explain: "the AI that plans each replay and judges what it saw; where a transaction is shown, the agent paid for the call on Hedera" },
  INPUT_COST: { label: "Bought from other services", group: "cost", explain: "second opinions on undecided reports, bought over x402 from the agent's own Hedera account" },
  GAS_COST: { label: "Network fees", group: "cost", explain: "Hedera fees for contract calls and public log messages" },
  COMPUTE_COST: { label: "Compute", group: "cost", explain: "the browser machine that runs the replays" },
  PAYOUT: { label: "Paid to testers", group: "passthrough", explain: "moved from a developer's budget to a tester; not the agent's money" },
  REFUND: { label: "Refunds", group: "passthrough", explain: "unspent budget returned to a developer; not the agent's money" },
};

/** One sentence for the top of the books. */
export function booksSentence(pnl: AgentPnl, network: Net): string {
  const where = network === "mainnet" ? "Hedera mainnet" : "Hedera testnet";
  const result = pnl.profitUsd >= 0 ? `a profit of ${fmtUsd(pnl.profitUsd)}` : `a loss of ${fmtUsd(-pnl.profitUsd)}`;
  return `The agent has earned ${fmtUsd(pnl.revenueUsd)} and spent ${fmtUsd(pnl.costsUsd)} on ${where}, ${result}.`;
}

export type KindRow = { kind: LedgerKind; label: string; explain: string; group: KindGroup; usd: number; n: number; share: number };

/**
 * Rows for "where the money came from and went": revenue first, then costs, then money that only passed through.
 * `share` is the row's size relative to revenue (0..1), for drawing a bar; pass-through rows are not compared.
 */
export function kindRows(pnl: AgentPnl): KindRow[] {
  const order: LedgerKind[] = ["FEE", "SLASH", "LLM_COST", "INPUT_COST", "GAS_COST", "COMPUTE_COST", "PAYOUT", "REFUND"];
  const base = pnl.revenueUsd > 0 ? pnl.revenueUsd : Math.max(pnl.costsUsd, 1e-9);
  return order.flatMap((kind) => {
    const k = pnl.byKind[kind];
    if (!k || !k.n) return [];
    const info = KIND_INFO[kind];
    const usd = info.group === "cost" ? -Math.abs(k.usd) : Math.abs(k.usd);
    const share = info.group === "passthrough" ? 0 : Math.min(1, Math.abs(usd) / base);
    return [{ kind, label: info.label, explain: info.explain, group: info.group, usd, n: k.n, share }];
  });
}

/** Profit as a share of revenue, rounded, or null when there is no revenue. */
export const margin = (pnl: AgentPnl) => (pnl.revenueUsd > 0 ? Math.round((pnl.profitUsd / pnl.revenueUsd) * 100) : null);

export type EntryReading = { what: string; who: string };

/** What a ledger entry means, in words, and who was on the other side. Falls back to the raw note. */
export function describeEntry(e: LedgerEntry): EntryReading {
  const note = (e.note ?? "").trim();
  let m: RegExpExecArray | null;
  switch (e.kind) {
    case "FEE":
      if (/payout fee/i.test(note)) return { what: "Took its 10% fee on top of a payout to a tester", who: "developer budget" };
      if (/report fee/i.test(note)) return { what: "Charged the fee for checking a bug report", who: "developer budget" };
      return { what: note || "Fee", who: "developer budget" };
    case "PAYOUT":
      if ((m = /^(low|medium|high) bug to (0\.0\.\d+)/i.exec(note))) return { what: `Paid a tester for a reproduced ${m[1].toLowerCase()}-severity bug`, who: m[2] };
      if ((m = /^session reward (\S+)/i.exec(note))) return { what: "Paid a tester for a genuine session of real use", who: `session ${m[1]}` };
      return { what: note || "Paid a tester", who: "tester" };
    case "SLASH":
      if ((m = /bond slash (0\.0\.\d+)/i.exec(note))) return { what: "Could not reproduce a report, so took 0.10 USDC of the tester's bond", who: m[1] };
      return { what: note || "Slashed a tester's bond", who: "tester" };
    case "REFUND":
      return { what: note || "Returned unspent budget to a developer", who: "developer" };
    case "LLM_COST":
      // Paid on Hedera to the team's own LLM treasury: "<what>: <model> call paid to the LLM treasury 0.0.x over x402 (...)".
      if ((m = /^(.*?): (\S+) call paid to the LLM treasury (0\.0\.\d+)/i.exec(note)))
        return { what: `Paid the team's LLM treasury on Hedera for a model call (${/^session review/i.test(m[1]) ? "reviewing a session" : "checking a report"}, ${m[2]})`, who: `LLM treasury ${m[3]}` };
      if ((m = /^session review (\S+)/i.exec(note))) return { what: "Paid for the model call that reviewed a session", who: "model provider" };
      if (/plan|judge/i.test(note)) return { what: "Paid for the model calls that planned a replay and judged it", who: "model provider" };
      return { what: note || "Model call", who: "model provider" };
    case "GAS_COST":
      if ((m = /(\d+) contract txs? \+ (\d+) HCS messages?/i.exec(note)))
        return { what: `Paid Hedera network fees for ${m[1]} contract ${m[1] === "1" ? "call" : "calls"} and ${m[2]} public log ${m[2] === "1" ? "message" : "messages"}`, who: "Hedera" };
      return { what: note || "Network fees", who: "Hedera" };
    case "COMPUTE_COST":
      return { what: note || "Paid for replay compute", who: "compute provider" };
    case "INPUT_COST":
      if ((m = /^second opinion from (\S+) over x402/i.exec(note))) return { what: "Bought a second opinion on a report from another service, over x402", who: m[1] };
      return { what: note || "Bought an input from another service", who: "other service" };
  }
}

/** Signed amount from the agent's point of view: pass-through money is shown unsigned (it never was the agent's). */
export function entryAmount(e: LedgerEntry): { text: string; tone: "ok" | "no" | "mute" } {
  const g = KIND_INFO[e.kind]?.group ?? "passthrough";
  if (g === "passthrough") return { text: fmtUsd(Math.abs(e.amountUsd)), tone: "mute" };
  const v = g === "cost" ? -Math.abs(e.amountUsd) : Math.abs(e.amountUsd);
  return { text: fmtUsd(v, { sign: true }), tone: v >= 0 ? "ok" : "no" };
}
