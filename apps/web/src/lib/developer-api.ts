// Developer side of the dashboard: plain readings of campaign data and the calls behind them. The network itself
// (type, default, API hosts, links) lives in ./network.ts. Kept free of React so it can be unit-tested with `node --test`.
import { apiBase, NET_INFO, type Net } from "./network.ts";
import { groupReports, type ReportLike } from "./reports.ts";
import type { Rail, RailInfo } from "./rail.ts";

// ---------------------------------------------------------------- API shapes (mirror packages/types and apps/api)

export type Severity = "low" | "medium" | "high";
export type Verdict = "PENDING" | "REPRODUCED" | "NOT_REPRODUCED" | "INCONCLUSIVE" | "DUPLICATE";

export type Campaign = {
  id: string;
  appUrl: string;
  status: "DRAFT" | "FUNDED" | "ENDED";
  budgetUsdc: number;
  spentUsdc: number;
  payouts: { session: number; bug: Record<Severity, number> };
  endsAt: string;
  chainCampaignId: number;
  /** The Hedera account that funded the campaign. Newer API only. */
  developerAccountId?: string;
  /** Where the money lives. Missing means Hedera. */
  rail?: Rail;
};

export type ReplayStep = { action: string; selector?: string; url?: string; value?: string };

export type Evidence = {
  timeline?: string[];
  steps?: ReplayStep[];
  runLog?: string[];
  errors?: string[];
  testerErrors?: string[];
  failedRequests?: string[];
  visible?: string;
  finalUrl?: string;
  expect?: string;
};

export type Report = {
  id: string;
  sessionId: string;
  title: string;
  expected: string;
  actual: string;
  verdict: Verdict;
  severity?: Severity;
  reason?: string;
  evidence?: Evidence;
  screenshotUrl?: string;
  duplicateOf?: string;
  reviewedBy?: "agent" | "developer";
  payoutTx?: string;
  hcsSeq?: number;
  moneyError?: string;
  /** What the tester was really paid. Newer API only; older reports fall back to the reason text and the payout table. */
  paidUsdc?: number;
  /** The report fee really charged, 0 when none. Newer API only. */
  feeChargedUsdc?: number;
  /** When the report was sent, if the API says. */
  createdAt?: string;
  rail?: Rail;
};

export type Session = {
  id: string;
  campaignId: string;
  testerId: string;
  startedAt: string;
  endedAt?: string;
  eventCount: number;
  verdict?: "ACCEPTED" | "REJECTED";
  reviewReason?: string;
  payoutTx?: string;
};

export type AgentInfo = {
  network: Net;
  escrowContractId: string;
  usdcTokenId: string;
  verdictsTopicId: string;
  ledgerTopicId: string;
  fees: { payoutFeeRate: number; reportFeeUsdc: number; bondUsdc: number; slashUsdc: number };
  /** Settlement rails this network offers. Missing means Hedera only. */
  rails?: RailInfo[];
};

/** Used when /api/agent cannot be reached; the same values the API returns today. */
export const DEFAULT_FEES: AgentInfo["fees"] = { payoutFeeRate: 0.1, reportFeeUsdc: 0.05, bondUsdc: 0.5, slashUsdc: 0.1 };

// ---------------------------------------------------------------- plain readings

/** A session needs this many recorded events before the agent reviews it for the session reward (apps/api). */
export const MIN_EVENTS_FOR_SESSION_REVIEW = 20;

/** The amount in the agent's note "budget low: paid 0.863636 of 3 USDC", or null when the payout was not capped. */
export function cappedPaidUsdc(reason: string | undefined): number | null {
  const m = /budget low: paid (\d+(?:\.\d+)?) of/.exec(reason ?? "");
  return m ? Number(m[1]) : null;
}

/** What the payout table says a report's severity is worth; 0 unless it was reproduced. */
export function reportTableUsdc(c: Pick<Campaign, "payouts">, r: Pick<Report, "verdict" | "severity">): number {
  return r.verdict === "REPRODUCED" && r.severity ? (c.payouts.bug[r.severity] ?? 0) : 0;
}

/**
 * What a report really paid the tester. The API's `paidUsdc` when it has one; otherwise, for older reports, the capped
 * amount from the agent's "budget low" note, else the payout table. Nothing unless a payout went through.
 */
export function reportPaidUsdc(c: Pick<Campaign, "payouts">, r: Pick<Report, "verdict" | "severity" | "payoutTx" | "paidUsdc" | "reason">): number {
  if (typeof r.paidUsdc === "number" && Number.isFinite(r.paidUsdc)) return Math.max(r.paidUsdc, 0);
  if (r.verdict !== "REPRODUCED" || !r.payoutTx || !r.severity) return 0;
  return cappedPaidUsdc(r.reason) ?? reportTableUsdc(c, r);
}

/**
 * The report fee really charged for a report. The API's `feeChargedUsdc` when it has one. For older reports: the agent
 * charges the fee once its replay has run, whatever the verdict, so it was charged unless the reason says "No fee
 * charged", the money error says the report fee failed, or there is no evidence (the replay never ran).
 */
export function reportFeeUsdc(
  r: Pick<Report, "verdict" | "reason" | "moneyError" | "evidence" | "feeChargedUsdc">,
  feeUsdc: number = DEFAULT_FEES.reportFeeUsdc,
): number {
  if (typeof r.feeChargedUsdc === "number" && Number.isFinite(r.feeChargedUsdc)) return Math.max(r.feeChargedUsdc, 0);
  if (r.verdict === "PENDING" || !r.evidence) return 0;
  if (/no fee charged/i.test(r.reason ?? "") || /report fee/i.test(r.moneyError ?? "")) return 0;
  return feeUsdc;
}

/** The agent checks a report in about a minute; one still unchecked after this long is not going to finish. */
export const STUCK_AFTER_MS = 15 * 60_000;

/**
 * True when a report still "being checked" will never get a verdict: its campaign has ended, or it is older than
 * STUCK_AFTER_MS. The age comes from `createdAt` when the API sends it, else from the end of the report's session (a
 * report is sent during its session, so it is at least that old). Without either, only the campaign's end counts.
 */
export function isStuck(r: Pick<Report, "verdict" | "createdAt">, live: boolean, now: number | null, sessionEndedAt?: string): boolean {
  if (r.verdict !== "PENDING") return false;
  if (!live) return true;
  const since = Date.parse(r.createdAt ?? sessionEndedAt ?? "");
  return now != null && Number.isFinite(since) && now - since > STUCK_AFTER_MS;
}

export type ReportContext = { live: boolean; now: number | null; sessions?: readonly Pick<Session, "id" | "endedAt">[] };

/** A report with its money worked out once (paid, payout table, check fee) and whether a pending check is stuck. */
export type ReadReport = Report & { paidUsdc: number; tableUsdc: number; feeUsdc: number; stuck: boolean };

export function readReport(
  c: Pick<Campaign, "payouts">,
  r: Report,
  fees: Pick<AgentInfo["fees"], "reportFeeUsdc"> = DEFAULT_FEES,
  ctx: ReportContext = { live: true, now: null },
): ReadReport {
  const sessionEnd = ctx.sessions?.find((s) => s.id === r.sessionId)?.endedAt;
  return {
    ...r,
    paidUsdc: reportPaidUsdc(c, r),
    tableUsdc: reportTableUsdc(c, r),
    feeUsdc: reportFeeUsdc(r, fees.reportFeeUsdc),
    stuck: isStuck(r, ctx.live, ctx.now, sessionEnd),
  };
}

export function sessionPaidUsdc(c: Pick<Campaign, "payouts">, s: Pick<Session, "verdict" | "payoutTx">): number {
  return s.verdict === "ACCEPTED" && s.payoutTx ? c.payouts.session : 0;
}

/** Everything that reached testers: verified bugs plus session rewards. The rest of `spentUsdc` went to the agent as fees. */
export function paidToTesters(c: Pick<Campaign, "payouts">, reports: readonly Report[], sessions: readonly Session[]): number {
  const sum = reports.reduce((t, r) => t + reportPaidUsdc(c, r), 0) + sessions.reduce((t, s) => t + sessionPaidUsdc(c, s), 0);
  return Math.round(sum * 1e6) / 1e6;
}

/** The API keeps status FUNDED until the refund runs, so the end time decides whether a campaign is still live. */
export function isLive(c: Pick<Campaign, "status" | "endsAt">, now: number): boolean {
  return c.status === "FUNDED" && new Date(c.endsAt).getTime() > now;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "41 min", "3 h 5 min", "2 days". Rounded down; under a minute reads "less than a minute". */
export function durationText(ms: number): string {
  const min = Math.floor(Math.max(ms, 0) / 60_000);
  if (min < 1) return "less than a minute";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return plural(Math.floor(h / 24), "day");
}

/** Short length for a session: "3 min 10 s", "48 s". */
export function sessionLength(s: Pick<Session, "startedAt" | "endedAt">): string | null {
  if (!s.endedAt) return null;
  const sec = Math.max(0, Math.round((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 1000));
  if (sec < 60) return `${sec} s`;
  return sec % 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec / 60} min`;
}

/** The one sentence at the top of the campaign page. */
export function statusSentence(c: Pick<Campaign, "status" | "endsAt">, reports: readonly ReportLike[], now: number): string {
  const live = isLive(c, now);
  const start = live ? "Your campaign is live." : "Your campaign has ended.";
  if (reports.length === 0) {
    return live ? `${start} No bug reports yet. They appear here as soon as a tester sends one.` : `${start} It received no bug reports.`;
  }
  const groups = groupReports(reports, live);
  const needs = groups.needsYou.length;
  const checking = groups.inProgress.filter((r) => r.verdict === "PENDING").length;
  const parts = [`${plural(reports.length, "report")} so far`];
  if (needs) parts.push(`${needs} ${needs === 1 ? "needs" : "need"} your decision`);
  else if (checking) parts.push(`${checking} being checked by the agent`);
  else parts.push("nothing needs you");
  return `${start} ${parts.join(", ")}.`;
}

export type SessionOutcome = { label: string; tone: "ok" | "no" | "wait" | "info" | "mute"; detail: string };

/** What happened to a session's reward, in words. */
export function sessionOutcome(s: Session, rewardUsdc: number): SessionOutcome {
  if (s.verdict === "ACCEPTED") {
    return s.payoutTx
      ? { label: "Reward paid", tone: "ok", detail: s.reviewReason ?? `The agent judged this a genuine visit and paid ${rewardUsdc.toFixed(2)} USDC.` }
      : { label: "Accepted, not paid", tone: "wait", detail: s.reviewReason ?? "Judged genuine, but no payment went through (the reward may be 0 or the budget ran out)." };
  }
  if (s.verdict === "REJECTED") return { label: "No reward", tone: "mute", detail: s.reviewReason ?? "The agent did not judge this a genuine visit." };
  if (!s.endedAt) return { label: "In progress", tone: "info", detail: "The tester is still using your app." };
  if (s.eventCount < MIN_EVENTS_FOR_SESSION_REVIEW) {
    return { label: "Too short to review", tone: "mute", detail: `Fewer than ${MIN_EVENTS_FOR_SESSION_REVIEW} recorded events, so it earns no reward.` };
  }
  return { label: "Being reviewed", tone: "info", detail: "The agent is looking at this visit to decide on the reward." };
}

/** HashScan wants transaction ids as 0.0.1-123-456 rather than the SDK form 0.0.1@123.456. */
export function hashscanTxId(txId: string): string {
  const m = /^(\d+\.\d+\.\d+)@(\d+)\.(\d+)$/.exec(txId.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : txId.trim();
}

/** The agent's replay step in words: "Clicked #add", "Typed "WELCOME5" into #coupon". */
export function stepText(s: ReplayStep): string {
  const target = s.selector ?? s.url ?? "";
  switch (s.action) {
    case "goto":
      return `Opened ${s.url ?? "the app"}`;
    case "click":
      return `Clicked ${target}`;
    case "fill":
    case "type":
      return `Typed "${s.value ?? ""}" into ${target}`;
    case "press":
      return `Pressed ${s.value ?? target}`;
    case "select":
      return `Picked "${s.value ?? ""}" in ${target}`;
    default:
      return [s.action, target, s.value ? `"${s.value}"` : ""].filter(Boolean).join(" ");
  }
}

/** The tester's recorded step in words. The agent writes them like `click <button id="add">Add to cart`. */
export function timelineText(line: string): string {
  const nav = /^navigate\s+(.+)$/.exec(line);
  if (nav) return `Opened ${nav[1]}`;
  const typed = /^type\s+("[^"]*")\s+into\s+<[^>]*>(?:\s*\(inside\s+"([^"]+)"\))?/.exec(line);
  if (typed) return `Typed ${typed[1]} into ${typed[2] ? `"${typed[2]}"` : "a field"}`;
  const click = /^click\s+<(\w+)[^>]*>(.*)$/.exec(line);
  if (click) {
    const text = click[2].trim();
    return text ? `Clicked "${text}"` : `Clicked a ${click[1]}`;
  }
  return line;
}

export type StepPair = { tester?: string; agent?: string; agentOk?: boolean; agentNote?: string };

/**
 * Lines up what the tester did with what the agent did, step by step. The agent's run log says whether each of its
 * steps worked ("ok: ..." or anything else for a failure).
 */
export function pairSteps(ev: Evidence | undefined): StepPair[] {
  const tester = ev?.timeline ?? [];
  const steps = ev?.steps ?? [];
  const log = ev?.runLog ?? [];
  const n = Math.max(tester.length, steps.length);
  const rows: StepPair[] = [];
  for (let i = 0; i < n; i++) {
    const entry = log[i];
    const ok = entry === undefined ? undefined : /^ok\b/i.test(entry);
    rows.push({
      tester: tester[i] === undefined ? undefined : timelineText(tester[i]),
      agent: steps[i] ? stepText(steps[i]) : undefined,
      agentOk: steps[i] ? ok : undefined,
      agentNote: steps[i] && ok === false ? entry : undefined,
    });
  }
  return rows;
}

/** "shop.example.com" from "https://shop.example.com/"; the input itself if it is not a URL. */
export function appHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Live campaigns first (soonest to end first), then ended ones (most recent first). */
export function sortCampaigns<T extends Pick<Campaign, "status" | "endsAt">>(list: readonly T[], now: number): T[] {
  const end = (c: T) => new Date(c.endsAt).getTime();
  return [...list].sort((a, b) => {
    const la = isLive(a, now);
    const lb = isLive(b, now);
    if (la !== lb) return la ? -1 : 1;
    return la ? end(a) - end(b) : end(b) - end(a);
  });
}

/** The one sentence at the top of the campaigns list. */
const runsClause = (testRuns: number) =>
  testRuns ? ` ${plural(testRuns, "test run")} ${testRuns === 1 ? "is" : "are"} listed separately at the bottom.` : "";
const waitingClause = (needsYou: number) =>
  needsYou ? ` ${plural(needsYou, "report")} ${needsYou === 1 ? "is" : "are"} waiting for a developer's decision.` : "";

export function listSentence(list: readonly Pick<Campaign, "status" | "endsAt">[], needsYou: number, now: number, net: Net, testRuns = 0): string {
  const runs = runsClause(testRuns);
  if (list.length === 0) return `There are no campaigns on ${net} yet.${runs}`;
  const live = list.filter((c) => isLive(c, now)).length;
  const ended = list.length - live;
  const head =
    live === 0
      ? `No campaign is running on ${net} right now; ${plural(ended, "campaign")} ${ended === 1 ? "has" : "have"} ended.`
      : `${plural(live, "campaign")} ${live === 1 ? "is" : "are"} running on ${net}${ended ? `, ${ended} ended` : ""}.`;
  return `${head}${waitingClause(needsYou)}${runs}`;
}

/** A Hedera account id such as 0.0.1234567, trimmed, or null. */
export function parseAccountId(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const v = input.trim();
  return /^0\.0\.\d{1,12}$/.test(v) ? v : null;
}

/**
 * The campaigns funded by one account, from the answer to `/api/campaigns?developer=`. An API that supports the
 * parameter filters itself; an older one ignores it and sends every campaign. When the rows say who funded them, filter
 * on that. When they do not, the answer was filtered only if it is empty or shorter than the full list (`allCount`,
 * when known); otherwise `filtered` is false and the list is every campaign. (An account that funded every campaign
 * reads as unfiltered: the two answers cannot be told apart.)
 */
export function campaignsOf<T extends Pick<Campaign, "developerAccountId">>(
  list: readonly T[],
  account: string,
  allCount?: number,
): { list: T[]; filtered: boolean } {
  if (list.some((c) => typeof c.developerAccountId === "string")) return { list: list.filter((c) => c.developerAccountId === account), filtered: true };
  const serverFiltered = list.length === 0 || (allCount != null && list.length < allCount);
  return { list: [...list], filtered: serverFiltered };
}

/** The one sentence at the top of the campaigns list when it shows a single developer's campaigns. */
export function mineSentence(
  account: string,
  list: readonly Pick<Campaign, "status" | "endsAt">[],
  needsYou: number,
  now: number,
  net: Net,
  testRuns = 0,
): string {
  const runs = runsClause(testRuns);
  if (list.length === 0) return `No campaign on ${net} was funded by ${account}.${runs}`;
  const live = list.filter((c) => isLive(c, now)).length;
  const parts = [live ? `${live} running` : "", list.length - live ? `${list.length - live} ended` : ""].filter(Boolean).join(", ");
  const what = list.length === 1 ? "the one campaign" : `the ${list.length} campaigns`;
  return `Showing ${what} funded by ${account} on ${net}: ${parts}.${waitingClause(needsYou)}${runs}`;
}

// ---------------------------------------------------------------- new campaign: form

export const DURATIONS = [
  { seconds: 30 * 60, label: "30 minutes" },
  { seconds: 24 * 3600, label: "24 hours" },
  { seconds: 3 * 24 * 3600, label: "3 days" },
] as const;

export type CampaignForm = {
  appUrl: string;
  username: string;
  password: string;
  session: string;
  low: string;
  medium: string;
  high: string;
  budget: string;
  durationSec: number;
};

export type CampaignPlan = {
  appUrl: string;
  payouts: Campaign["payouts"];
  budgetUsdc: number;
  durationSec: number;
  testAccount?: { username: string; password: string };
};

/** An http(s) URL without a trailing slash, or null. */
export function normaliseAppUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

const money = (s: string): number | null => {
  if (!/^\d+(\.\d{1,6})?$/.test(s.trim())) return null;
  return Number(s.trim());
};

/** What one verified bug of this size really costs the budget: the payout, the agent's share on top, and the report fee. */
export function bugCost(payout: number, fees: AgentInfo["fees"]): number {
  return Math.round((payout * (1 + fees.payoutFeeRate) + fees.reportFeeUsdc) * 1e6) / 1e6;
}

/** Checks the form and turns it into what the wallet and the API need. Every error is a sentence a newcomer can act on. */
export function validateCampaignForm(f: CampaignForm, fees: AgentInfo["fees"]): { errors: Partial<Record<keyof CampaignForm, string>>; plan?: CampaignPlan } {
  const errors: Partial<Record<keyof CampaignForm, string>> = {};
  const appUrl = normaliseAppUrl(f.appUrl);
  if (!appUrl) errors.appUrl = "Enter the full address people use to open your app, starting with https://.";
  const session = money(f.session);
  if (session === null) errors.session = "Enter an amount such as 0.25, or 0 for no session reward.";
  const bug = { low: money(f.low), medium: money(f.medium), high: money(f.high) };
  for (const k of ["low", "medium", "high"] as const) {
    if (bug[k] === null || bug[k] === 0) errors[k] = "Enter an amount above 0, such as 1.00.";
  }
  const budget = money(f.budget);
  if (budget === null || budget === 0) errors.budget = "Enter a budget above 0, in USDC.";
  else if (bug.high && budget < bugCost(bug.high, fees)) {
    errors.budget = `The budget must cover at least one high bug with fees: ${bugCost(bug.high, fees).toFixed(2)} USDC.`;
  }
  const user = f.username.trim();
  if ((user === "") !== (f.password === "")) errors.username = "Fill in both the username and the password, or leave both empty.";
  if (!DURATIONS.some((d) => d.seconds === f.durationSec)) errors.durationSec = "Pick how long the campaign runs.";
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    plan: {
      appUrl: appUrl!,
      payouts: { session: session!, bug: { low: bug.low!, medium: bug.medium!, high: bug.high! } },
      budgetUsdc: budget!,
      durationSec: f.durationSec,
      testAccount: user ? { username: user, password: f.password } : undefined,
    },
  };
}

/** "Covers about 3 high bugs, or 36 session rewards, including fees." */
export function budgetCoverage(budget: number, payouts: Campaign["payouts"], fees: AgentInfo["fees"]): string {
  if (!(budget > 0) || !(payouts.bug.high > 0)) return "";
  const highs = Math.floor(budget / bugCost(payouts.bug.high, fees));
  const sessions = payouts.session > 0 ? Math.floor(budget / (payouts.session * (1 + fees.payoutFeeRate))) : 0;
  const bugs = `${plural(highs, "high bug")}`;
  return sessions ? `Covers about ${bugs}, or ${plural(sessions, "session reward")}, including fees.` : `Covers about ${bugs}, including fees.`;
}

// ---------------------------------------------------------------- new campaign: install check

/** True for loopback, private, link-local and other addresses that must never be fetched on a user's behalf. */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  if (v.includes(":")) return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  return false;
}

export type InstallCheck = { state: "found" | "other-page" | "missing" | "unreachable"; message: string };

/** Reads the answer of `<app>/tester` as a plain sentence. The qa-init tester page mentions "qa-init" in its HTML. */
export function readInstallCheck(status: number | null, body: string, location?: string | null): InstallCheck {
  if (status === null) {
    return { state: "unreachable", message: "Could not reach your app. Check the address and that the app is deployed and public." };
  }
  if (status >= 300 && status < 400) {
    return { state: "other-page", message: `Your app redirects /tester${location ? ` to ${location}` : ""}. Use the final address of your app and check again.` };
  }
  if (status === 404) {
    return { state: "missing", message: "Your app has no /tester page yet. Run npx qa-init in your project, deploy, then check again." };
  }
  if (status >= 400) return { state: "unreachable", message: `Your app answered /tester with an error (status ${status}).` };
  if (/qa-init/i.test(body)) return { state: "found", message: "Found the qa-init tester page at /tester. The package is installed." };
  return { state: "other-page", message: "A page answers at /tester, but it does not look like the qa-init tester page. Check that the package is installed." };
}

// ---------------------------------------------------------------- new campaign: wallet calls (Hedera EVM)

const evm = (net: Net, rpcUrl: string) => ({
  chainId: `0x${NET_INFO[net].chainId.toString(16)}`,
  chainName: `Hedera ${NET_INFO[net].label}`,
  rpcUrl,
  mirror: NET_INFO[net].mirror,
  explorer: NET_INFO[net].hashscan,
});

/** What a browser wallet needs to switch to Hedera's EVM network: chain 296 (0x128) on testnet, 295 (0x127) on mainnet. */
export const HEDERA_EVM: Record<Net, { chainId: string; chainName: string; rpcUrl: string; mirror: string; explorer: string }> = {
  testnet: evm("testnet", "https://testnet.hashio.io/api"),
  mainnet: evm("mainnet", "https://mainnet.hashio.io/api"),
};

/** The EVM address Hedera gives every entity id (0.0.N becomes 0x000...N in hex). */
export function longZeroAddress(entityId: string): string {
  const m = /^0\.0\.(\d+)$/.exec(entityId.trim());
  if (!m) throw new Error(`not a Hedera entity id: ${entityId}`);
  return `0x${BigInt(m[1]).toString(16).padStart(40, "0")}`;
}

/** USDC has 6 decimals on Hedera. */
export const toMicroUsdc = (usdc: number): bigint => BigInt(Math.round(usdc * 1e6));

const word = (hex: string) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const uint = (n: bigint | number) => word(BigInt(n).toString(16));

// keccak256 selectors of the signatures in the comments, worked out once with js-sha3. The tests check the escrow ABI
// still has these signatures; approve / allowance / balanceOf are the standard ERC-20 ones Hedera tokens answer to.
export const SELECTOR = {
  approve: "0x095ea7b3", // approve(address,uint256)
  allowance: "0xdd62ed3e", // allowance(address,address)
  balanceOf: "0x70a08231", // balanceOf(address)
  createCampaign: "0x99fd22f1", // createCampaign(uint256,uint64)
  stakeBond: "0x0f1c6ec6", // stakeBond(uint256), checked with ethers' id() on 2026-12-06
} as const;
/** Gas for approve and stakeBond on the escrow (stakeBond pulls USDC through the HTS facade, about 1M is safe). */
export const BOND_GAS = 1_000_000;
/** topic0 of CampaignCreated(uint256 indexed id, address indexed developer, uint256, uint64, int64, address). */
export const CAMPAIGN_CREATED_TOPIC = "0x531b9bb1ff62cb77ca3b180e1f926b37751c269422d407069bf8e94faa1f240c";

export const encodeApprove = (spender: string, amount: bigint) => `${SELECTOR.approve}${word(spender)}${uint(amount)}`;
export const encodeAllowance = (owner: string, spender: string) => `${SELECTOR.allowance}${word(owner)}${word(spender)}`;
export const encodeBalanceOf = (owner: string) => `${SELECTOR.balanceOf}${word(owner)}`;
export const encodeCreateCampaign = (budget: bigint, durationSec: number) => `${SELECTOR.createCampaign}${uint(budget)}${uint(durationSec)}`;
export const encodeStakeBond = (amount: bigint) => `${SELECTOR.stakeBond}${uint(amount)}`;

/**
 * Why a connected wallet must not stake for this tester, or null when it may. The escrow keys bonds by the sender's
 * address, so a bond staked from another account would not count for this tester.
 */
export function stakeAccountProblem(walletAccountId: string | null, testerAccountId: string): string | null {
  if (!walletAccountId) return "Connected, but Hedera does not know this address yet. Send it a little HBAR first so the account exists.";
  if (walletAccountId !== testerAccountId) {
    return `Your wallet is on account ${walletAccountId}, but this tester is registered to ${testerAccountId}. Switch to that account in your wallet and connect again; a bond staked from another account would not count.`;
  }
  return null;
}

/** The new campaign's id inside the escrow, read from the CampaignCreated event in the transaction receipt. */
export function campaignIdFromLogs(logs: readonly { address?: string; topics?: readonly string[] }[], escrow: string): number | null {
  for (const log of logs) {
    if (log.address && log.address.toLowerCase() !== escrow.toLowerCase()) continue;
    if (log.topics?.[0]?.toLowerCase() === CAMPAIGN_CREATED_TOPIC && log.topics[1]) return Number(BigInt(log.topics[1]));
  }
  return null;
}

// ---------------------------------------------------------------- calls

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readError(res: Response): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : `${res.status} ${res.statusText}`;
}

/** GET from the qa-init API on one network. Always fresh: campaign data changes while you look at it. */
export async function apiGet<T>(net: Net, path: string): Promise<T> {
  const res = await fetch(`${apiBase(net)}${path}`, { cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, await readError(res));
  return (await res.json()) as T;
}

export type CampaignBundle = { campaign: Campaign; reports: Report[]; sessions: Session[]; agent: AgentInfo | null };

/** Everything the campaign page needs, or null when the campaign does not exist on this network. */
export async function loadCampaign(net: Net, id: string): Promise<CampaignBundle | null> {
  const safe = encodeURIComponent(id);
  try {
    const [campaign, reports, sessions, agent] = await Promise.all([
      apiGet<Campaign>(net, `/api/campaigns/${safe}`),
      apiGet<Report[]>(net, `/api/campaigns/${safe}/reports`),
      apiGet<Session[]>(net, `/api/campaigns/${safe}/sessions`),
      apiGet<AgentInfo>(net, "/api/agent").catch(() => null),
    ]);
    return { campaign, reports, sessions, agent };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** Turns a failed review call into something the developer can act on. */
export function reviewErrorText(status: number, apiMessage: string): string {
  if (status === 401) return "That developer key does not belong to this campaign. Check you pasted the whole key.";
  if (status === 409) {
    // The API says why: already decided, the campaign is no longer active, or the agent never checked the report.
    if (!apiMessage || /only unreviewed INCONCLUSIVE/i.test(apiMessage) || /^409\b/.test(apiMessage)) {
      return "This report was already decided. Reload the page to see the result.";
    }
    const s = apiMessage.trim();
    return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? "" : "."} Nothing was paid or charged.`;
  }
  if (status === 400) return `The API refused the decision: ${apiMessage}.`;
  if (status === 429) return "Too many requests. Wait a minute and try again.";
  return `The decision did not go through (${apiMessage}). Nothing was paid or charged; try again.`;
}

export type ReviewDecision = { decision: "REPRODUCED" | "NOT_REPRODUCED"; severity?: Severity; note?: string };

/** POST /api/reports/:id/review with the developer key. Resolves to an error sentence, or null when it was queued. */
export async function postReview(net: Net, reportId: string, devToken: string, body: ReviewDecision): Promise<string | null> {
  try {
    const res = await fetch(`${apiBase(net)}/api/reports/${encodeURIComponent(reportId)}/review`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dev-token": devToken.trim() },
      body: JSON.stringify(body),
    });
    return res.ok ? null : reviewErrorText(res.status, await readError(res));
  } catch {
    return "Could not reach the qa-init API. Check your connection and try again; nothing was paid or charged.";
  }
}

export type RegisterCampaignReq = {
  appUrl: string;
  /** A Hedera account id, or on the Tachi rail the developer's EVM address. */
  developerAccountId: string;
  rail?: Rail;
  chainCampaignId: number;
  payouts: Campaign["payouts"];
  testAccount?: { username: string; password: string };
  endsAt: string;
};
export type RegisteredCampaign = Campaign & { devToken: string };

export function registerErrorText(status: number, apiMessage: string): string {
  if (status === 403) return "The escrow says this campaign was funded by a different account. Use the account that signed the funding.";
  if (status === 409) return "This escrow campaign is already registered with qa-init. Open it from the campaigns list.";
  if (/not active on-chain/.test(apiMessage)) {
    return "The escrow does not show this campaign as active yet. Hedera takes a few seconds to settle; try again shortly.";
  }
  if (status === 400) return `The API refused the campaign: ${apiMessage}.`;
  return `Registration did not go through (${apiMessage}). Your money is safe in the escrow; try again.`;
}

/** POST /api/campaigns. The API reads the budget and end time from the escrow itself, not from this request. */
export async function registerCampaign(net: Net, body: RegisterCampaignReq): Promise<{ campaign: RegisteredCampaign } | { error: string }> {
  try {
    const res = await fetch(`${apiBase(net)}/api/campaigns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { error: registerErrorText(res.status, await readError(res)) };
    return { campaign: (await res.json()) as RegisteredCampaign };
  } catch {
    return { error: "Could not reach the qa-init API. Your money is safe in the escrow; check your connection and try again." };
  }
}
