// Developer side of the dashboard: which network, where its API lives, and plain readings of campaign data.
// Kept free of React so it can be unit-tested with `node --test`.

export type Net = "testnet" | "mainnet";

export const NETS: readonly Net[] = ["testnet", "mainnet"];

/** Anything that is not exactly "mainnet" means testnet, so a stray or missing `?net=` never touches real money. */
export function parseNet(value: unknown): Net {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "mainnet" ? "mainnet" : "testnet";
}

const DEFAULT_API: Record<Net, string> = {
  testnet: "https://testnet.35-154-253-246.sslip.io",
  mainnet: "https://api.35-154-253-246.sslip.io",
};

export function apiBase(net: Net): string {
  const fromEnv = net === "mainnet" ? process.env.NEXT_PUBLIC_API_MAINNET : process.env.NEXT_PUBLIC_API_TESTNET;
  return (fromEnv || DEFAULT_API[net]).replace(/\/$/, "");
}

/** Adds `?net=mainnet` to an in-app link. Testnet is the default and stays out of the URL. */
export function withNet(href: string, net: Net): string {
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  if (net === "mainnet") params.set("net", "mainnet");
  else params.delete("net");
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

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
};

/** Used when /api/agent cannot be reached; the same values the API returns today. */
export const DEFAULT_FEES: AgentInfo["fees"] = { payoutFeeRate: 0.1, reportFeeUsdc: 0.05, bondUsdc: 0.5, slashUsdc: 0.1 };

// ---------------------------------------------------------------- plain readings

/** A session needs this many recorded events before the agent reviews it for the session reward (apps/api). */
export const MIN_EVENTS_FOR_SESSION_REVIEW = 20;

/** What a report paid the tester, worked out from the campaign's payout table. Nothing unless a payout went through. */
export function reportPaidUsdc(c: Pick<Campaign, "payouts">, r: Pick<Report, "verdict" | "severity" | "payoutTx">): number {
  if (r.verdict !== "REPRODUCED" || !r.payoutTx || !r.severity) return 0;
  return c.payouts.bug[r.severity] ?? 0;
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
export function statusSentence(c: Pick<Campaign, "status" | "endsAt">, reports: readonly Pick<Report, "verdict" | "reviewedBy">[], now: number): string {
  const live = isLive(c, now);
  const start = live ? "Your campaign is live." : "Your campaign has ended.";
  if (reports.length === 0) {
    return live ? `${start} No bug reports yet. They appear here as soon as a tester sends one.` : `${start} It received no bug reports.`;
  }
  const needs = reports.filter((r) => r.verdict === "INCONCLUSIVE" && r.reviewedBy !== "developer").length;
  const checking = reports.filter((r) => r.verdict === "PENDING").length;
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
export function listSentence(list: readonly Pick<Campaign, "status" | "endsAt">[], needsYou: number, now: number, net: Net): string {
  if (list.length === 0) return `There are no campaigns on ${net} yet.`;
  const live = list.filter((c) => isLive(c, now)).length;
  const ended = list.length - live;
  const head =
    live === 0
      ? `No campaign is running on ${net} right now; ${plural(ended, "campaign")} ${ended === 1 ? "has" : "have"} ended.`
      : `${plural(live, "campaign")} ${live === 1 ? "is" : "are"} running on ${net}${ended ? `, ${ended} ended` : ""}.`;
  return needsYou ? `${head} ${plural(needsYou, "report")} ${needsYou === 1 ? "is" : "are"} waiting for a developer's decision.` : head;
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
  if (status === 409) return "This report was already decided. Reload the page to see the result.";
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
