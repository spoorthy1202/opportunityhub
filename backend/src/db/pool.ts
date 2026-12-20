import fs from 'fs';
import { Pool, PoolClient, PoolConfig, QueryResultRow } from 'pg';
import type { ConnectionOptions } from 'tls';
import { env, EnvConfig } from '../config/env';

export function buildPgSslConfig(cfg: Pick<EnvConfig, 'DATABASE_SSL' | 'DATABASE_SSL_CA_PATH'>): PoolConfig['ssl'] {
  if (cfg.DATABASE_SSL === 'disable') return false;
  if (cfg.DATABASE_SSL === 'require') {
    return { rejectUnauthorized: false };
  }
  const sslOpts: ConnectionOptions = { rejectUnauthorized: true };
  if (cfg.DATABASE_SSL_CA_PATH) {
    sslOpts.ca = fs.readFileSync(cfg.DATABASE_SSL_CA_PATH, 'utf8');
  }
  return sslOpts;
}

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  ssl: buildPgSslConfig(env),
});

pool.on('error', (err) => {
  console.error('[db] Unexpected error on idle PostgreSQL client:', err.message);
});

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T[]> {
  const res = await pool.query<T>(text, params);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  params: unknown[] = []
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** Runs fn inside a transaction; commits on success, rolls back cleanly on throw. */
export async function withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'error',
          message: 'Transaction rollback failed',
          detail: rollbackErr instanceof Error ? rollbackErr.message : 'Unknown rollback error',
        })
      );
    }
    throw err;
  } finally {
    client.release();
  }
}
