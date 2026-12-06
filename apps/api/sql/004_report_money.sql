-- What really moved for each report, written by the agent. NULL = report still pending or older than these columns.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS paid_usdc NUMERIC;   -- paid to the tester for this report (capped payouts included)
ALTER TABLE reports ADD COLUMN IF NOT EXISTS fee_usdc NUMERIC;    -- report fee charged, 0 when none
CREATE INDEX IF NOT EXISTS reports_tester ON reports (tester_id, created_at DESC);
