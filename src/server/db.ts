import { mkdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { config } from './config.ts';

type Row = Record<string, any>;
export interface Sql {
  query<T = Row>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Sql {
  /** Runs fn in one transaction. Any throw rolls everything back. */
  tx<T>(fn: (sql: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Public databases (Neon) need SSL. Local ones, and private-network hosts like Render's "dpg-abc-a", do not offer it. */
export function needsSsl(url: string): boolean {
  const { hostname, searchParams } = new URL(url);
  return hostname.includes('.') && hostname !== '127.0.0.1' && searchParams.get('sslmode') !== 'disable';
}

function hosted(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10, ssl: needsSsl(url) ? { rejectUnauthorized: true } : undefined });
  pool.on('error', (e) => console.error('pg pool error', e.message));
  return {
    query: async (text, params) => (await pool.query(text, params)).rows as any,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async (t, p) => (await client.query(t, p)).rows as any });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function embedded(dir: string): Db {
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = dir ? new PGlite(dir) : new PGlite();
  return {
    query: async (text, params) => (await lite.query(text, params)).rows as any,
    tx: (fn) => lite.transaction((t) => fn({ query: async (q, p) => (await t.query(q, p)).rows as any })) as any,
    close: () => lite.close(),
  };
}

/** Hosted Postgres when a URL is given, otherwise embedded Postgres. The SQL is the same for both. */
export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<Db> {
  const url = opts.url ?? config.databaseUrl;
  const db = url ? hosted(url) : embedded(opts.dir ?? config.pgliteDir);
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const stmt of schema.split(';').map((s) => s.trim()).filter(Boolean)) await db.query(stmt);
  return db;
}
