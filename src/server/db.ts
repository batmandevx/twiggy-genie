import { mkdirSync, readFileSync } from 'node:fs';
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
  readonly storage: 'hosted' | 'embedded';
}

/** Public databases (Neon) need SSL. Local ones, and private-network hosts like Render's "dpg-abc-a", do not offer it. */
export function needsSsl(url: string): boolean {
  const { hostname, searchParams } = new URL(url);
  return hostname.includes('.') && hostname !== '127.0.0.1' && searchParams.get('sslmode') !== 'disable';
}

function hosted(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 8000, ssl: needsSsl(url) ? { rejectUnauthorized: true } : undefined });
  pool.on('error', (e) => console.error('pg pool error', e.message));
  return {
    storage: 'hosted',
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

async function embedded(dir: string): Promise<Db> {
  // Loaded only when used: it is 20 MB of WebAssembly that a hosted deployment never needs.
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const lite = dir ? new PGlite(dir) : new PGlite();
  return {
    storage: 'embedded',
    query: async (text, params) => (await lite.query(text, params)).rows as any,
    tx: (fn) => lite.transaction((t) => fn({ query: async (q, p) => (await t.query(q, p)).rows as any })) as any,
    close: () => lite.close(),
  };
}

async function reachable(db: Db, tries: number): Promise<boolean> {
  for (let i = 1; i <= tries; i++) {
    try { await db.query('SELECT 1'); return true; } catch (e: any) { console.error(`database not reachable (${i}/${tries}):`, e.message); }
    if (i < tries) await new Promise((r) => setTimeout(r, 3000));
  }
  return false;
}

/**
 * Hosted Postgres when a URL is given, otherwise embedded Postgres. The SQL is the same for both.
 * With fallback on, an unreachable hosted database (free plans expire) means a working app with temporary
 * storage instead of no app. /healthz says which one is in use.
 */
export async function openDb(opts: { url?: string; dir?: string; fallback?: boolean } = {}): Promise<Db> {
  const url = opts.url ?? config.databaseUrl;
  let db = url ? hosted(url) : await embedded(opts.dir ?? config.pgliteDir);
  if (url && opts.fallback && !(await reachable(db, 5))) {
    console.error('Using embedded Postgres. Data will not survive a restart.');
    await db.close().catch(() => {});
    db = await embedded(opts.dir ?? config.pgliteDir);
  }
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8').replace(/--.*$/gm, '');
  for (const stmt of schema.split(';').map((s) => s.trim()).filter(Boolean)) await db.query(stmt);
  return db;
}
