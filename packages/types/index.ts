// Shared types: the contract between the dashboard, the tester package, the API and the agent.
// Mirrors the "API contract" section of the PRD. Change both together.

export type Verdict = 'PENDING' | 'REPRODUCED' | 'NOT_REPRODUCED' | 'INCONCLUSIVE' | 'DUPLICATE';
export type SessionVerdict = 'ACCEPTED' | 'REJECTED'; // participation reward review
export type Severity = 'low' | 'medium' | 'high';
/** Where a campaign's money lives. Tachi tx ids are 64 hex chars (no '@'): https://signet.tachibtcscan.com/tx/<hash> */
export type Rail = 'hedera' | 'tachi';

export type Campaign = {
  rail: Rail;
  id: string;
  appUrl: string;
  status: 'DRAFT' | 'FUNDED' | 'ENDED';
  budgetUsdc: number;
  spentUsdc: number;
  payouts: { session: number; bug: Record<Severity, number> };
  endsAt: string; // ISO
  chainCampaignId: number; // campaign id inside CampaignEscrow
};

export type Tester = {
  id: string;
  hederaAccountId: string;
  github: string;
  bondUsdc: number;
  earnedUsdc: number;
  ensName?: string; // Phase 3
  tachiAddress: string | null; // lower-case EVM address on Tachi, set with PUT /api/testers/:id/tachi-address
  tachiBonded: boolean | null; // live hasBond on the Tachi escrow; null when the rail is off, no address, or the read failed
};

/** PUT /api/testers/:id/tachi-address -> Tester. 400 bad address, 403 wrong key, 409 address used by another tester. */
export type SetTachiAddressReq = { testerKey: string; tachiAddress: string };
export type SetTachiAddressRes = Tester;

/** 409 from POST /api/tester-sessions on a tachi campaign. */
export type TachiSessionError = { error: string; code: 'TACHI_ADDRESS_REQUIRED' | 'TACHI_BOND_REQUIRED' };

export type Session = {
  id: string;
  campaignId: string;
  testerId: string;
  startedAt: string;
  endedAt?: string;
  eventCount: number;
  verdict?: SessionVerdict; // set after the session ends
};

export type BugReport = {
  id: string;
  rail: Rail; // the campaign's rail: payoutTx is a Hedera tx id or a Tachi tx hash
  sessionId: string;
  title: string;
  expected: string;
  actual: string;
  verdict: Verdict;
  severity?: Severity;
  reason?: string;
  evidence?: {
    timeline: string[]; // what the tester did, as the agent read it
    steps: { action: string; selector?: string; url?: string; value?: string }[]; // what the agent replayed
    runLog: string[]; errors: string[]; testerErrors: string[]; failedRequests: string[];
    visible: string; finalUrl: string; expect: string;
    // Advice the agent bought from another model over x402 when it could not decide. Never changes the verdict.
    secondOpinion?: { text: string | null; model: string; seller: string; payTo: string; txId: string | null; costUsd: number };
  };
  screenshotUrl?: string; // relative to the API: the agent's final screen
  duplicateOf?: string; // report id already paid for the same bug
  reviewedBy?: 'agent' | 'developer';
  payoutTx?: string; // Hedera transaction id
  hcsSeq?: number; // sequence number on the verdicts topic
  moneyError?: string; // a fee, payout, slash or HCS record failed after the verdict; needs an operator
  // What really moved, written by the agent. null = still pending, or a report older than these fields.
  paidUsdc: number | null; // paid to the tester for this report (a capped payout shows the capped amount; 0 when unpaid)
  feeChargedUsdc: number | null; // report fee charged to the campaign for this report (0 when none)
};

/** GET /api/testers/:id/reports: newest first, at most 100. 404 { error } for an unknown tester. */
export type TesterReport = BugReport & { campaignId: string; appUrl: string };
export type TesterReportsRes = TesterReport[];

/** GET /api/campaigns?developer=0.0.x (or a Tachi 0x address)&rail=: filters are optional; 400 for an unknown rail. */
export type CampaignListQuery = { developer?: string; rail?: Rail };
export type CampaignListRes = Campaign[];

export type LedgerEntry = {
  at: string;
  kind: 'FEE' | 'PAYOUT' | 'SLASH' | 'REFUND' | 'LLM_COST' | 'GAS_COST' | 'COMPUTE_COST' | 'INPUT_COST';
  amountUsd: number;
  txId?: string;
  hcsSeq?: number;
  note?: string;
};

// --- API request/response shapes

/** POST /api/testers. testerKey is returned once, when the tester is first registered: store it next to the tester id. */
export type RegisterTesterRes = { id: string; testerKey?: string };
/** testerKey is required for every tester that was registered with one; 403 without it, 403 if the tester is blocked. */
/** handoff: true (qa-init's own site) -> StartSessionHandoffRes instead of StartSessionRes; botd may be omitted then. */
export type StartSessionReq = { campaignId: string; testerId: string; testerKey: string; turnstileToken: string; botd?: unknown; handoff?: boolean };
export type StartSessionRes = { sessionId: string; token: string; expiresAt: string };
/** pass: one-time, valid 120 s. Send the browser to `${appUrl}/tester#qa-pass=${pass}`. */
export type StartSessionHandoffRes = { sessionId: string; pass: string; passExpiresAt: string; appUrl: string };
/** POST /api/tester-sessions/redeem (the tester package). 201 StartSessionRes; 410 PassError; 403 when botd.bot or ORIGIN_MISMATCH. */
export type RedeemPassReq = { pass: string; campaignId: string; botd?: unknown };
export type PassError = { error: string; code: 'PASS_INVALID' | 'ORIGIN_MISMATCH' };

export type EventBatchReq = {
  seq: number;
  events: unknown[]; // rrweb events
  consoleErrors: string[];
  failedRequests: { url: string; status: number }[];
};

export type CreateReportReq = { sessionId: string; title: string; expected: string; actual: string; atTimestamp: number };
export type CreateReportRes = { reportId: string };

// Flow: developer approves USDC and calls CampaignEscrow.createCampaign(budget, duration) from their wallet,
// reads the new id (campaignCount), then registers it here. Budget and end time are read from the chain.
export type CreateCampaignReq = {
  rail?: Rail; // default 'hedera'; 'tachi' only when the API lists it in GET /api/agent rails
  appUrl: string;
  developerAccountId: string; // must be the account that funded the on-chain campaign (on tachi: its 0x EVM address)
  chainCampaignId: number; // id in CampaignEscrow (hedera) or TachiCampaignEscrow (tachi)
  testAccount?: { username: string; password: string };
  payouts: Campaign['payouts'];
  endsAt: string;
};

export type CreateCampaignRes = Campaign & { devToken: string }; // shown once; send as x-dev-token on developer calls

// Developer decision on an INCONCLUSIVE report (header x-dev-token). REPRODUCED pays, NOT_REPRODUCED slashes the bond.
export type ReviewReportReq = { decision: 'REPRODUCED' | 'NOT_REPRODUCED'; severity?: Severity; note?: string };

export type AgentInfo = {
  network: 'testnet' | 'mainnet'; escrowContractId: string; usdcTokenId: string;
  verdictsTopicId: string; ledgerTopicId: string; agentProfileTopicId?: string; uaid?: string; // HCS-14 Universal Agent ID
  fees: { payoutFeeRate: number; reportFeeUsdc: number; bondUsdc: number; slashUsdc: number };
  rails: RailInfo[]; // always hedera; tachi only when the server runs with TACHI_RAIL=1
};
export type RailInfo =
  | { id: 'hedera' }
  | { id: 'tachi'; network: 'tachi-signet'; chainId: string; escrow: string; token: string; explorer: string; agentEvm: string };
export type AgentPnl = { revenueUsd: number; costsUsd: number; profitUsd: number; paidToTestersUsd: number; reportsVerified: number };
