-- LLM treasury: one row per Claude call made for a verified payment.
-- status: settled = the payment went through (tx_id set);
--         unsettled = Claude answered but the facilitator did not confirm the payment, so the answer was withheld
--         (the Claude cost still counts toward the daily budget).
CREATE TABLE IF NOT EXISTS treasury_calls (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payer TEXT NOT NULL,               -- Hedera account that paid
  tier TEXT NOT NULL,                -- fast | strong
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'settled',
  tx_id TEXT,                        -- Hedera transaction id of the settlement
  asset TEXT,                        -- 0.0.0 = HBAR, else the HTS token id
  amount TEXT,                       -- smallest units of asset
  price_usd NUMERIC NOT NULL DEFAULT 0,      -- what the payer paid, in USD (0 when unsettled)
  llm_cost_usd NUMERIC NOT NULL DEFAULT 0,   -- Claude cost estimated from token usage
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  error TEXT
);
CREATE INDEX IF NOT EXISTS treasury_calls_at ON treasury_calls (at);
CREATE INDEX IF NOT EXISTS treasury_calls_payer_at ON treasury_calls (payer, at);
