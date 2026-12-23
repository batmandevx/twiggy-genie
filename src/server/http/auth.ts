import type { NextFunction, Request, Response } from 'express';
import type { Db } from '../db.ts';
import { AppError } from '../domain/errors.ts';
import { resolveToken } from '../domain/users.ts';

export const SESSION_COOKIE = 'twiggy_session';

declare global {
  namespace Express {
    interface Request { userId: string }
  }
}

const bearer = (req: Request) => req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];

/** Web and REST: a session cookie, or any of the user's bearer tokens. */
export const requireUser = (db: Db) => async (req: Request, _res: Response, next: NextFunction) => {
  const token = bearer(req) ?? req.cookies?.[SESSION_COOKIE];
  const hit = token && (await resolveToken(db, token));
  if (!hit) throw new AppError('UNAUTHENTICATED', 'Log in first.', 401);
  req.userId = hit.userId;
  next();
};

/** MCP: only tokens made for assistants. A stolen web session is not an MCP key. */
export const requireMcpToken = (db: Db, metadataUrl: string) => async (req: Request, res: Response, next: NextFunction) => {
  const token = bearer(req);
  const hit = token && (await resolveToken(db, token));
  if (!hit || hit.kind !== 'mcp') {
    res.status(401).set('WWW-Authenticate', `Bearer realm="twiggy", resource_metadata="${metadataUrl}"`)
      .json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or invalid bearer token.' } });
    return;
  }
  req.userId = hit.userId;
  next();
};

/** Fixed-window limiter kept in memory. Enough for one instance; move to Redis before adding a second. */
export function rateLimit(max: number, windowMs: number, key: (req: Request) => string) {
  const seen = new Map<string, { n: number; reset: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const now = Date.now();
    if (seen.size > 10_000) for (const [k, v] of seen) if (v.reset < now) seen.delete(k);
    const k = key(req);
    const slot = seen.get(k);
    if (!slot || slot.reset < now) seen.set(k, { n: 1, reset: now + windowMs });
    else if (++slot.n > max) throw new AppError('RATE_LIMITED', 'Too many requests. Wait a minute and try again.', 429);
    next();
  };
}
