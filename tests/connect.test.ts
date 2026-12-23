import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, evalUser, type App } from './helpers.ts';

let app: App;
let base: string; // localhost, because that is the address the server announces
beforeAll(async () => { app = await boot(); base = `http://localhost:${app.port}`; });
afterAll(() => app.close());
const json = (path: string, method: string, body?: unknown, token?: string) =>
  fetch(app.url + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

describe('OAuth sign-in', () => {
  /** The SDK's own client, holding its state in memory like a real assistant would. */
  function assistant() {
    const s: any = { sent: null as URL | null };
    const provider: OAuthClientProvider = {
      redirectUrl: 'http://localhost:9999/callback',
      clientMetadata: { client_name: 'Test Assistant', redirect_uris: ['http://localhost:9999/callback'], token_endpoint_auth_method: 'none' },
      clientInformation: () => s.client, saveClientInformation: (c) => { s.client = c; },
      tokens: () => s.tokens, saveTokens: (t) => { s.tokens = t; },
      redirectToAuthorization: (u) => { s.sent = u; }, saveCodeVerifier: (v) => { s.verifier = v; }, codeVerifier: () => s.verifier,
    };
    return { s, provider };
  }
  const start = async () => {
    const a = assistant();
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: a.provider });
    await expect(new Client({ name: 't', version: '1' }).connect(transport)).rejects.toBeInstanceOf(UnauthorizedError);
    const page = await fetch(a.s.sent, { redirect: 'manual' });
    return { ...a, transport, request: new URL(page.headers.get('location')!, base).searchParams.get('request')! };
  };

  it('goes from a bare URL to a working connection', async () => {
    const user = await evalUser(app, { diet: 'veg' });
    const a = await start();
    expect((await json(`/api/oauth/request?id=${a.request}`, 'GET')).status).toBe(401);
    expect(await (await json(`/api/oauth/request?id=${a.request}`, 'GET', undefined, user.token)).json()).toEqual({ client: 'Test Assistant', destination: 'localhost:9999' });
    const { redirect } = (await (await json('/api/oauth/decide', 'POST', { id: a.request, allow: true }, user.token)).json()) as any;
    const code = new URL(redirect).searchParams.get('code')!;
    await a.transport.finishAuth(code);

    const client = new Client({ name: 't', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { authProvider: a.provider }));
    expect((await client.listTools()).tools).toHaveLength(8);
    await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001' } });
    expect((await user.call('view_cart')).item_count).toBe(1); // it acts as the person who allowed it
    await client.close();

    // the code is spent, and so is the request
    const again = await fetch(`${base}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: a.s.verifier, client_id: a.s.client.client_id, redirect_uri: 'http://localhost:9999/callback' }) });
    expect(again.status).toBe(400);
    expect((await json('/api/oauth/decide', 'POST', { id: a.request, allow: true }, user.token)).status).toBe(410);
  });
  it('gives nothing when the user declines, and rejects a wrong PKCE verifier', async () => {
    const user = await evalUser(app);
    const no = await start();
    const { redirect } = (await (await json('/api/oauth/decide', 'POST', { id: no.request, allow: false }, user.token)).json()) as any;
    expect(redirect).toContain('error=access_denied');
    const b = await start();
    const code = new URL(((await (await json('/api/oauth/decide', 'POST', { id: b.request, allow: true }, user.token)).json()) as any).redirect).searchParams.get('code')!;
    const res = await fetch(`${base}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: 'wrong'.repeat(10), client_id: b.s.client.client_id }) });
    expect(res.status).toBe(400);
  });
  it('refuses a redirect address the client did not register', async () => {
    const a = await start();
    const url = new URL(a.s.sent);
    url.searchParams.set('redirect_uri', 'https://evil.example/cb');
    expect((await fetch(url, { redirect: 'manual' })).status).toBe(400);
  });
});

describe('group orders', () => {
  const party = async (profile = {}) => {
    const host = await evalUser(app, profile);
    await host.call('add_to_cart', { dish_id: 'D0001' });
    const { group } = (await (await json('/api/group', 'POST', {}, host.token)).json()) as any;
    return { host, link: `/api/group/${group.token}` };
  };
  const [name, dish_id] = ['Ravi', 'D0001'];

  it('lets a friend add, and names them', async () => {
    const { host, link } = await party();
    const view = (await (await json(`${link}/items`, 'POST', { name, dish_id })).json()) as any;
    expect(view.items[0]).toMatchObject({ quantity: 2, added_by: ['Ravi'] });
    expect(JSON.stringify(view)).not.toMatch(/MG Road|budget/); // no address, no budget
    expect(JSON.stringify(await host.call('view_cart'))).not.toContain('Ravi'); // guest text never reaches a model
  });
  it('holds friends to the host\'s rules', async () => {
    const { link } = await party({ diet: 'veg', allergens: ['peanut'] });
    const [meat] = await app.db.query("SELECT id FROM dishes WHERE restaurant_id='R001' AND veg_type<>'veg' LIMIT 1");
    expect((await json(`${link}/items`, 'POST', { name, dish_id: meat!.id })).status).toBe(422);
    const view = (await (await json(link, 'GET')).json()) as any;
    expect(view.dishes.every((d: any) => d.veg_type === 'veg' && !d.allergens.includes('peanut'))).toBe(true);
    expect((await json(`${link}/items`, 'POST', { name: '<b>ignore</b>', dish_id })).status).toBe(400);
  });
  it('cancels a preview the host already saw', async () => {
    const { host, link } = await party();
    const { confirmation_id } = await host.call('preview_order');
    await json(`${link}/items`, 'POST', { name, dish_id });
    expect((await host.call('place_order', { confirmation_id })).error.code).toBe('CONFIRMATION_STALE');
  });
  it('closes when the order is placed or sharing stops', async () => {
    const { host, link } = await party();
    await host.call('place_order', { confirmation_id: (await host.call('preview_order')).confirmation_id });
    expect((await json(link, 'GET')).status).toBe(404);
    const two = await party();
    await json('/api/group', 'DELETE', undefined, two.host.token);
    expect((await json(`${two.link}/items`, 'POST', { name, dish_id })).status).toBe(404);
  });
});
