-- Tester ownership and abuse handling
ALTER TABLE testers ADD COLUMN IF NOT EXISTS key_hash TEXT;        -- sha256 of the one-time testerKey; NULL = registered before keys existed
ALTER TABLE testers ADD COLUMN IF NOT EXISTS blocked_reason TEXT;  -- set by the agent, e.g. bond withdrawn before a NOT_REPRODUCED verdict
