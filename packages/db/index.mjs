// Tiny Postgres helper shared by the API and the agent.
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)), quiet: true });

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://qa:qa@127.0.0.1:5432/qa_init',
  max: 5,
});

export const q = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0];

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Run fn(client) in one transaction: committed when it returns, rolled back when it throws. */
export async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

export async function enqueue(kind, payload) {
  return one('INSERT INTO jobs (kind, payload) VALUES ($1, $2) RETURNING id', [kind, payload]);
}

/** Claim the oldest queued job (safe with several workers). */
export async function claimJob() {
  return one(`UPDATE jobs SET status='running', attempts=attempts+1, updated_at=now()
    WHERE id = (SELECT id FROM jobs WHERE status='queued' ORDER BY created_at
                FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING *`);
}

export async function finishJob(id, error) {
  await q(`UPDATE jobs SET status=$2, error=$3, updated_at=now() WHERE id=$1`,
    [id, error ? 'failed' : 'done', error ? String(error).slice(0, 2000) : null]);
}

export async function migrate(sqlText) {
  await pool.query(sqlText);
}
