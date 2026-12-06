-- qa-init core schema (Phase 1)
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  chain_campaign_id INT,             -- id inside CampaignEscrow
  developer_account TEXT NOT NULL,   -- Hedera account id
  app_url TEXT NOT NULL,
  test_account JSONB,
  payouts JSONB NOT NULL,            -- {session, bug:{low,medium,high}} in USDC
  budget_usdc NUMERIC NOT NULL DEFAULT 0,
  spent_usdc NUMERIC NOT NULL DEFAULT 0,
  ends_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'FUNDED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS testers (
  id TEXT PRIMARY KEY,
  hedera_account_id TEXT NOT NULL UNIQUE,
  evm_address TEXT NOT NULL,
  github TEXT,
  bond_usdc NUMERIC NOT NULL DEFAULT 0,
  earned_usdc NUMERIC NOT NULL DEFAULT 0,
  ens_name TEXT,                     -- Phase 3
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  tester_id TEXT NOT NULL REFERENCES testers(id),
  token_hash TEXT NOT NULL,
  bot_checks JSONB,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  event_count INT NOT NULL DEFAULT 0,
  verdict TEXT
);

CREATE TABLE IF NOT EXISTS session_events (
  id BIGSERIAL PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  seq INT NOT NULL,
  events JSONB NOT NULL,
  console_errors JSONB NOT NULL DEFAULT '[]',
  failed_requests JSONB NOT NULL DEFAULT '[]',
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (session_id, seq)
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  tester_id TEXT NOT NULL REFERENCES testers(id),
  title TEXT NOT NULL,
  expected TEXT NOT NULL,
  actual TEXT NOT NULL,
  at_ts BIGINT,
  verdict TEXT NOT NULL DEFAULT 'PENDING',
  severity TEXT,
  reason TEXT,
  evidence JSONB,
  payout_tx TEXT,
  hcs_seq INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind TEXT NOT NULL,                -- FEE | PAYOUT | SLASH | REFUND | LLM_COST | GAS_COST | COMPUTE_COST | INPUT_COST (bought over x402)
  amount_usd NUMERIC NOT NULL,
  campaign_id TEXT,
  report_id TEXT,
  tx_id TEXT,
  hcs_seq INT,
  note TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,                -- verify_report | review_session
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed
  attempts INT NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_queued ON jobs (status, created_at);
