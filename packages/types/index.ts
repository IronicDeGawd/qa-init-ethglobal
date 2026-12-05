// Shared types: the contract between the dashboard, the tester package, the API and the agent.
// Mirrors the "API contract" section of the PRD. Change both together.

export type Verdict = 'PENDING' | 'REPRODUCED' | 'NOT_REPRODUCED' | 'INCONCLUSIVE';
export type Severity = 'low' | 'medium' | 'high';

export type Campaign = {
  id: string;
  appUrl: string;
  status: 'DRAFT' | 'FUNDED' | 'ENDED';
  budgetUsdc: number;
  spentUsdc: number;
  payouts: { session: number; bug: Record<Severity, number> };
  endsAt: string; // ISO
  escrowContractId?: string; // Hedera contract id, e.g. 0.0.123
};

export type Tester = {
  id: string;
  hederaAccountId: string;
  github: string;
  bondUsdc: number;
  earnedUsdc: number;
  ensName?: string; // Phase 3
};

export type Session = {
  id: string;
  campaignId: string;
  testerId: string;
  startedAt: string;
  endedAt?: string;
  eventCount: number;
  verdict?: Verdict; // consumer-session review
};

export type BugReport = {
  id: string;
  sessionId: string;
  title: string;
  expected: string;
  actual: string;
  verdict: Verdict;
  severity?: Severity;
  reason?: string;
  evidence?: { screenshotUrl: string; steps: string[]; consoleErrors: string[] };
  payoutTx?: string; // Hedera transaction id
  hcsSeq?: number; // sequence number on the verdicts topic
};

export type LedgerEntry = {
  at: string;
  kind: 'FEE' | 'PAYOUT' | 'SLASH' | 'REFUND' | 'LLM_COST' | 'COMPUTE_COST';
  amountUsd: number;
  txId?: string;
  hcsSeq?: number;
  note?: string;
};

// --- API request/response shapes

export type StartSessionReq = { campaignId: string; testerId: string; turnstileToken: string; botd: unknown };
export type StartSessionRes = { sessionId: string; token: string; expiresAt: string };

export type EventBatchReq = {
  seq: number;
  events: unknown[]; // rrweb events
  consoleErrors: string[];
  failedRequests: { url: string; status: number }[];
};

export type CreateReportReq = { sessionId: string; title: string; expected: string; actual: string; atTimestamp: number };
export type CreateReportRes = { reportId: string };

export type CreateCampaignReq = {
  appUrl: string;
  testAccount?: { username: string; password: string };
  payouts: Campaign['payouts'];
  endsAt: string;
};
