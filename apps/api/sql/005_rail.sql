-- Settlement rails: a campaign's money lives on Hedera (default) or on Tachi Signet. Additive and idempotent.
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS rail TEXT NOT NULL DEFAULT 'hedera';
-- Escrow ids restart at 1 on each rail, so the same id may exist once per rail. The index keeps its old name,
-- campaigns_chain_id: 002_harden.sql runs before this file on every start and would otherwise recreate the
-- one-column index (and fail once two rails share an id).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'campaigns_chain_id'
             AND indexdef NOT LIKE '%rail%') THEN
    DROP INDEX campaigns_chain_id;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS campaigns_chain_id ON campaigns (rail, chain_campaign_id) WHERE chain_campaign_id IS NOT NULL;
-- The tester's Tachi EVM address (lower-case 0x + 40 hex): where Tachi payouts go and whose bond is checked.
ALTER TABLE testers ADD COLUMN IF NOT EXISTS tachi_address TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS testers_tachi_address ON testers (tachi_address) WHERE tachi_address IS NOT NULL;
