// Tiny Postgres helper shared by the API and the agent.
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: path.join(os.homedir(), '.qa-init', '.env'), quiet: true });

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://qa:qa@127.0.0.1:5432/qa_init',
  max: 5,
});

export const q = (text, params) => pool.query(text, params);
export const one = async (text, params) => (await pool.query(text, params)).rows[0];

export const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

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
