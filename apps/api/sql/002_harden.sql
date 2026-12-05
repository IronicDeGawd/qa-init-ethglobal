-- Phase 2: developer auth, on-chain linkage, evidence screenshots, duplicates, session payouts
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS dev_token_hash TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS campaigns_chain_id ON campaigns (chain_campaign_id) WHERE chain_campaign_id IS NOT NULL;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS screenshot TEXT;          -- base64 PNG of the agent's final screen
ALTER TABLE reports ADD COLUMN IF NOT EXISTS duplicate_of TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS reviewed_by TEXT;         -- 'agent' | 'developer'
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS payout_tx TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS review_reason TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS testers_evm ON testers (evm_address);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS money_error TEXT;         -- fee/payout/slash failed after the verdict; needs an operator
