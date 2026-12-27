import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = process.env;
const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) ? Number(v) : fallback);

export const config = {
  port: num(env.PORT, 8787),
  production: env.NODE_ENV === 'production',
  databaseUrl: env.DATABASE_URL || env.POSTGRES_URL || '',
  /** Address users and OAuth clients see. Render provides it; set PUBLIC_URL elsewhere. */
  publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/$/, ''),
  pgliteDir: env.PGLITE_DIR ?? '.data/pg',

  /** Orders above this always need a second, separate confirmation. */
  highValueLimit: 2000,
  confirmationTtlMs: num(env.CONFIRMATION_TTL_SECONDS, 600) * 1000,
  maxQuantity: 50,

  /** Real seconds that stand for one simulated minute of cooking or riding. */
  simSecondsPerMinute: num(env.SIM_SECONDS_PER_MINUTE, 4),
  enforceOpenHours: env.ENFORCE_OPEN_HOURS === 'true',
  evalTokenEnabled: env.EVAL_TOKEN_ENABLED !== 'false',
};
