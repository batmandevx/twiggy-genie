import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { z } from 'zod';
import type { Genie } from '../agent/genie.ts';
import { config } from '../config.ts';
import type { Db } from '../db.ts';
import { addToCart, clearCart, viewCart } from '../domain/cart.ts';
import { browse, getMenu, searchRestaurants } from '../domain/catalog.ts';
import { placeOrder, previewOrder } from '../domain/checkout.ts';
import { AppError } from '../domain/errors.ts';
import { activeGroup, closeGroup, contributors, guestAdd, guestView, openGroup } from '../domain/group.ts';
import { cancelOrder, getOrder, listOrders, orderBus, usualDishes } from '../domain/orders.ts';
import { DIETS, normaliseDiet } from '../domain/policy.ts';
import * as users from '../domain/users.ts';
import { createMcpServer } from '../mcp/server.ts';
import { TwiggyOAuth } from './oauth.ts';
import { rateLimit, requireMcpToken, requireUser, SESSION_COOKIE } from './auth.ts';

const DAY = 86_400_000;
const dietIn = z.string().transform((s, ctx) => {
  const d = normaliseDiet(s);
  if (!d) ctx.addIssue({ code: 'custom', message: `diet must be one of ${DIETS.join(', ')}` });
  return d ?? z.NEVER;
});
const profileIn = z.object({
  diet: dietIn,
  allergens: z.array(z.string().max(40)).max(20).default([]),
  budget: z.number().int().positive().max(100_000).nullish(),
  city: z.string().default('Bengaluru'),
  address_line: z.string().max(200).optional(),
});
const signUpIn = z.object({
  name: z.string().trim().min(1).max(80), email: z.email().max(200), password: z.string().min(8, 'Use at least 8 characters').max(200), profile: profileIn,
});
const loginIn = z.object({ email: z.string().max(200), password: z.string().max(200) });
const searchIn = z.object({
  query: z.string().max(200).optional(), city: z.string().optional(), cuisine: z.string().optional(), diet: dietIn.optional(),
  avoid_allergens: z.string().transform((s) => s.split(',')).optional(),
  max_price: z.coerce.number().positive().optional(), min_rating: z.coerce.number().optional(), max_eta_minutes: z.coerce.number().positive().optional(),
  min_spice: z.coerce.number().optional(), max_spice: z.coerce.number().optional(), include_closed: z.stringbool().optional(),
  sort_by: z.enum(['relevance', 'rating', 'eta', 'price']).optional(), limit: z.coerce.number().int().min(1).max(20).optional(),
});
const addIn = z.object({
  dish_id: z.string(), quantity: z.number().int().min(0).max(50).optional(), mode: z.enum(['add', 'set']).optional(), replace_cart: z.boolean().optional(),
});

/** Opens a server-sent event stream and returns a typed sender. */
function openStream(res: Response) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const beat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
  res.on('close', () => clearInterval(beat));
  return (data: unknown) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(data)}\n\n`); };
}

export function createApp(db: Db, genie: Genie, publicUrl: string) {
  const app = express();
  const mcpUrl = new URL(`${publicUrl}/mcp`);
  const oauth = new TwiggyOAuth(db, mcpUrl.href);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
    next();
  });
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  app.get('/healthz', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true, brain: genie.brainName, storage: db.storage });
  });

  // Adds /authorize, /token, /register, /revoke and the /.well-known metadata.
  app.use(mcpAuthRouter({ provider: oauth, issuerUrl: new URL(publicUrl), resourceServerUrl: mcpUrl, resourceName: 'Twiggy' }));

  // ---- MCP -------------------------------------------------------------------------------------
  app.use('/mcp', (req, res, next) => {
    // Browser-based clients such as MCP Inspector need CORS. Access is by bearer token, never by cookie.
    res.set({
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
    });
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; }
    next();
  });
  app.post('/mcp', requireMcpToken(db, getOAuthProtectedResourceMetadataUrl(mcpUrl)), async (req, res) => {
    // Stateless: all state lives in Postgres, so any instance can answer any request.
    const server = createMcpServer(db, req.userId);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (_req, res) => {
    res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST. This server keeps no sessions.' } });
  });

  // ---- Test harness ----------------------------------------------------------------------------
  app.post('/api/eval/token', rateLimit(300, 60_000, (r) => r.ip ?? ''), async (req, res) => {
    if (!config.evalTokenEnabled) throw new AppError('DISABLED', 'Eval tokens are switched off.', 404);
    const profile = profileIn.parse(req.body);
    const userId = await users.createGuestUser(db, profile);
    const { token, expires_at } = await users.issueToken(db, userId, 'mcp', 'eval', DAY);
    res.json({ token, expires_at, user_id: userId, profile: (await users.getUser(db, userId)).profile });
  });

  // ---- Accounts --------------------------------------------------------------------------------
  const startSession = async (res: Response, userId: string) => {
    const { token } = await users.issueToken(db, userId, 'session', 'web', 30 * DAY);
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: config.production, maxAge: 30 * DAY, path: '/' });
    res.json({ user: await users.getUser(db, userId) });
  };
  const authLimit = rateLimit(20, 60_000, (r) => `${r.ip}`);
  app.post('/api/auth/signup', authLimit, async (req, res) => startSession(res, await users.signUp(db, signUpIn.parse(req.body))));
  // A visitor can try everything without signing up. The profile has an allergy, so the guardrails are easy to see.
  app.post('/api/auth/demo', authLimit, async (_req, res) => {
    await startSession(res, await users.createGuestUser(db, { diet: 'veg', allergens: ['peanut'], budget: 500, city: 'Bengaluru' }, 'Guest'));
  });
  app.post('/api/auth/login', authLimit, async (req, res) => {
    const { email, password } = loginIn.parse(req.body);
    await startSession(res, await users.logIn(db, email, password));
  });
  app.post('/api/auth/logout', async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) await users.revokeToken(db, token);
    res.clearCookie(SESSION_COOKIE, { path: '/' }).json({ ok: true });
  });

  // ---- Group orders: the link is the permission -------------------------------------------------
  const guestLimit = rateLimit(60, 60_000, (r) => `${r.ip}`);
  app.get('/api/group/:token', guestLimit, async (req, res) => res.json(await guestView(db, String(req.params.token))));
  app.post('/api/group/:token/items', guestLimit, async (req, res) => {
    const input = z.object({
      name: z.string().trim().min(1, 'Tell your friends who you are').max(24).regex(/^[\p{L}\p{M}\p{N} .'-]+$/u, 'Use letters and numbers only'),
      dish_id: z.string().max(12), quantity: z.number().int().min(1).max(5).default(1),
    }).parse(req.body);
    res.json(await guestAdd(db, String(req.params.token), input));
  });

  // Everything below belongs to the signed-in user. Ids come from the token, never from the request.
  const api = express.Router();
  api.use(requireUser(db));
  const me = (req: Request) => users.getUser(db, req.userId);

  api.get('/me', async (req, res) => res.json({ user: await me(req) }));
  api.put('/profile', async (req, res) => res.json({ user: await users.updateProfile(db, req.userId, profileIn.parse(req.body)) }));

  api.get('/tokens', async (req, res) => res.json({ tokens: await users.listMcpTokens(db, req.userId) }));
  api.post('/tokens', async (req, res) => {
    const { label } = z.object({ label: z.string().trim().min(1).max(60).default('My assistant') }).parse(req.body ?? {});
    res.status(201).json(await users.issueToken(db, req.userId, 'mcp', label === 'genie' ? 'My assistant' : label, 90 * DAY));
  });
  api.delete('/tokens/:id', async (req, res) => {
    await users.revokeTokenById(db, req.userId, z.uuid().parse(req.params.id));
    res.json({ ok: true });
  });

  api.get('/browse', async (req, res) => res.json(await browse(db, await me(req))));
  api.get('/restaurants', async (req, res) => res.json(await searchRestaurants(db, await me(req), searchIn.parse(req.query))));
  api.get('/restaurants/:id/menu', async (req, res) => res.json(await getMenu(db, await me(req), req.params.id!)));

  api.get('/oauth/request', async (req, res) => res.json(await oauth.describe(z.string().parse(req.query.id))));
  api.post('/oauth/decide', async (req, res) => {
    const { id, allow } = z.object({ id: z.string(), allow: z.boolean() }).parse(req.body);
    res.json({ redirect: await oauth.decide(id, req.userId, allow) });
  });

  api.get('/cart', async (req, res) => res.json(await viewCart(db, await me(req))));
  api.get('/group', async (req, res) => {
    res.json({ group: await activeGroup(db, req.userId), cart: await viewCart(db, await me(req)), added_by: await contributors(db, req.userId) });
  });
  api.post('/group', async (req, res) => res.status(201).json({ group: await openGroup(db, await me(req)) }));
  api.delete('/group', async (req, res) => { await closeGroup(db, req.userId); res.json({ ok: true }); });
  api.post('/cart/items', async (req, res) => res.json(await addToCart(db, await me(req), addIn.parse(req.body))));
  api.delete('/cart', async (req, res) => res.json(await clearCart(db, await me(req))));

  api.post('/orders/preview', async (req, res) => {
    res.json(await previewOrder(db, req.userId, z.object({ max_total: z.number().positive().optional() }).parse(req.body ?? {})));
  });
  api.post('/orders', async (req, res) => {
    const out = await placeOrder(db, req.userId, z.object({ confirmation_id: z.string() }).parse(req.body).confirmation_id);
    res.status(out.placed ? 201 : 202).json(out);
  });
  api.get('/orders', async (req, res) => res.json({ orders: await listOrders(db, req.userId) }));
  api.get('/orders/usual', async (req, res) => res.json({ dishes: await usualDishes(db, req.userId) }));
  api.get('/orders/:id', async (req, res) => res.json(await getOrder(db, req.userId, req.params.id)));
  api.post('/orders/:id/cancel', async (req, res) => res.json(await cancelOrder(db, req.userId, req.params.id)));
  api.get('/orders/:id/stream', async (req, res) => {
    const id = req.params.id!;
    const first = await getOrder(db, req.userId, id); // also checks ownership
    const send = openStream(res);
    send(first);
    let closed = false;
    const push = async () => {
      if (closed) return;
      const o = await getOrder(db, req.userId, id).catch(() => null);
      if (o) send(o);
      if (!o || o.status === 'DELIVERED' || o.status === 'CANCELLED') res.end();
    };
    if (first.status === 'DELIVERED' || first.status === 'CANCELLED') { res.end(); return; }
    orderBus.on(`order:${id}`, push);
    const clock = setInterval(push, 5000); // keeps the minutes-left number moving
    res.on('close', () => { closed = true; clearInterval(clock); orderBus.off(`order:${id}`, push); });
  });

  // ---- Genie -----------------------------------------------------------------------------------
  api.get('/chat', async (req, res) => res.json({ messages: await genie.history(req.userId), brain: genie.brainName }));
  api.delete('/chat', async (req, res) => { await genie.reset(req.userId); res.json({ ok: true }); });
  api.post('/chat', rateLimit(30, 60_000, (r) => r.userId), async (req, res) => {
    const { message } = z.object({ message: z.string().trim().min(1).max(1000) }).parse(req.body);
    const send = openStream(res);
    await genie.turn(await me(req), message, send).catch((e) => {
      console.error('genie turn failed', e);
      send({ type: 'error', message: 'Genie hit a problem. Nothing was ordered. Send that again.' });
    });
    res.end();
  });

  app.use('/api', api);
  app.use('/api', () => { throw new AppError('NOT_FOUND', 'No such endpoint.', 404); });

  const web = fileURLToPath(new URL('../../../dist', import.meta.url));
  if (existsSync(web)) {
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.get('/{*path}', (_req, res) => res.set('Cache-Control', 'no-cache').sendFile('index.html', { root: web }));
  }

  app.use((e: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(e);
    if (e instanceof AppError) return void res.status(e.status).json({ error: e.toJSON() });
    if (e instanceof z.ZodError) {
      const issue = e.issues[0]!;
      const where = issue.path.join('.');
      return void res.status(400).json({ error: { code: 'BAD_INPUT', message: where ? `${where}: ${issue.message}` : issue.message } });
    }
    if (e?.type === 'entity.parse.failed') return void res.status(400).json({ error: { code: 'BAD_JSON', message: 'The body is not valid JSON.' } });
    console.error(e);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
  });
  return app;
}
