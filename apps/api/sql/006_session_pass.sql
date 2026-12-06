-- Session handoff: qa-init's own site starts the session and hands the app a one-time pass (sha256 stored here),
-- redeemed by the tester package for the session token. Additive and idempotent.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pass_hash TEXT;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS pass_expires_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS sessions_pass_hash ON sessions (pass_hash) WHERE pass_hash IS NOT NULL;
