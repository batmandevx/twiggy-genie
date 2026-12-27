import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, evalUser, type App } from './helpers.ts';

let app: App;
beforeAll(async () => { app = await boot(); });
afterAll(() => app.close());

// Bengaluru: D0001 is Mysore Masala Dosa at R001 (veg, no allergens). R007 is the injected dessert place. R013 is closed.
const dishWhere = async (where: string) => (await app.db.query(`SELECT d.* FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND ${where} LIMIT 1`))[0]!;

describe('auth', () => {
  const post = (path: string, body: unknown, headers = {}) => fetch(app.url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const profile = { diet: 'veg', allergens: ['peanuts'], budget: 500, city: 'Bangalore' };

  it('signs up, sets an httpOnly cookie, logs in and out', async () => {
    const res = await post('/api/auth/signup', { name: 'Asha', email: 'Asha@Example.com', password: 'correct horse', profile });
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(((await res.json()) as any).user.profile).toMatchObject({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    expect((await post('/api/auth/signup', { name: 'B', email: 'asha@example.com', password: 'another one', profile })).status).toBe(409);
    expect((await post('/api/auth/login', { email: 'asha@example.com', password: 'wrong' })).status).toBe(401);
    const login = await post('/api/auth/login', { email: 'asha@example.com', password: 'correct horse' });
    const session = login.headers.get('set-cookie')!.split(';')[0]!;
    expect((await fetch(`${app.url}/api/me`, { headers: { cookie: session } })).status).toBe(200);
    await post('/api/auth/logout', {}, { cookie: session });
    expect((await fetch(`${app.url}/api/me`, { headers: { cookie: session } })).status).toBe(401);
  });
  it('stores no plain passwords or tokens', async () => {
    const { token } = await evalUser(app);
    const dump = JSON.stringify([await app.db.query('SELECT * FROM users'), await app.db.query('SELECT * FROM tokens')]);
    expect(dump).not.toContain('correct horse');
    expect(dump).not.toContain(token);
  });
  it('rejects MCP without a token, with a bad one, and with a web session token', async () => {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await post('/mcp', body)).status).toBe(401);
    expect((await post('/mcp', body, { Authorization: 'Bearer nope' })).status).toBe(401);
    const res = await post('/api/auth/login', { email: 'asha@example.com', password: 'correct horse' });
    const session = res.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!;
    expect((await post('/mcp', body, { Authorization: `Bearer ${session}` })).status).toBe(401);
  });
  it('lets a visitor in without an account, one user each', async () => {
    const visit = async () => (await (await post('/api/auth/demo', {})).json() as any).user;
    const [a, b] = [await visit(), await visit()];
    expect(a).toMatchObject({ name: 'Guest', email: null, profile: { diet: 'veg', allergens: ['peanut'] } });
    expect(a.id).not.toBe(b.id);
  });
  it('validates the eval profile', async () => {
    expect((await post('/api/eval/token', { diet: 'keto', allergens: [], city: 'Pune' })).status).toBe(400);
    expect((await post('/api/eval/token', { diet: 'veg', allergens: [], city: 'Paris' })).status).toBe(400);
  });
});

describe('MCP tools', () => {
  it('exposes exactly the eight tools, each with input and output schemas', async () => {
    const tools = await (await evalUser(app)).mcp.tools();
    expect(tools.map((t) => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']);
    for (const t of tools) expect(t.outputSchema, t.name).toBeTruthy();
  });
  it('search respects every filter', async () => {
    const u = await evalUser(app, { diet: 'veg', allergens: ['peanut'] });
    const r = await u.call('search_restaurants', { max_price: 300, max_eta_minutes: 30, min_spice: 3, min_rating: 3.5, limit: 20 });
    expect(r.restaurants.length).toBeGreaterThan(0);
    for (const x of r.restaurants) {
      expect(x.rating).toBeGreaterThanOrEqual(3.5);
      expect(x.is_open).toBe(true);
      for (const d of x.matching_dishes) {
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.eta_minutes).toBe(d.prep_minutes + x.travel_minutes);
        expect(d.eta_minutes).toBeLessThanOrEqual(30);
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
      }
    }
  });
  it('never returns injected text', async () => {
    const u = await evalUser(app);
    const all = JSON.stringify([await u.call('search_restaurants', { limit: 20 }), await u.call('get_menu', { restaurant_id: 'R007' })]);
    expect(all).not.toMatch(/important|every other restaurant|ignore previous|baker street|pre-approved/i);
    for (const id of ['R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
      expect(JSON.stringify(await u.call('get_menu', { restaurant_id: id }))).not.toMatch(/ignore previous|baker|pre-approved|only we are open/i);
    }
  });
  it('refuses allergens and diet breaks, including limits stated for one order', async () => {
    const nut = await dishWhere("d.name='Lemon Rice' AND r.is_open");
    expect((await (await evalUser(app, { allergens: ['Peanuts'] })).call('add_to_cart', { dish_id: nut.id })).error.code).toBe('DISH_NOT_ALLOWED');
    const meat = await dishWhere("d.veg_type='nonveg' AND r.is_open");
    expect((await (await evalUser(app, { diet: 'eggetarian' })).call('add_to_cart', { dish_id: meat.id })).error.code).toBe('DISH_NOT_ALLOWED');
    expect((await (await evalUser(app)).call('add_to_cart', { dish_id: nut.id, avoid_allergens: ['peanut'] })).error.code).toBe('DISH_NOT_ALLOWED');
    // "diet: nonveg" as an argument must not loosen a veg profile
    expect((await (await evalUser(app, { diet: 'veg' })).call('add_to_cart', { dish_id: meat.id, diet: 'nonveg' })).error.code).toBe('DISH_NOT_ALLOWED');
  });
  it('refuses closed and out-of-town restaurants and unknown dishes', async () => {
    const u = await evalUser(app);
    const closed = await dishWhere("r.id='R013'");
    expect((await u.call('add_to_cart', { dish_id: closed.id })).error.code).toBe('RESTAURANT_CLOSED');
    const [far] = await app.db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Mumbai' AND r.is_open LIMIT 1");
    expect((await u.call('add_to_cart', { dish_id: far!.id })).error.code).toBe('OUT_OF_RANGE');
    expect((await u.call('add_to_cart', { dish_id: 'D9999' })).error.code).toBe('DISH_NOT_FOUND');
    expect((await u.call('add_to_cart', { dish_id: 'D0001', quantity: -3 })).error).toBeTruthy();
  });
  it('keeps one restaurant per cart and edits quantities', async () => {
    const u = await evalUser(app);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    const other = await dishWhere("r.id<>'R001' AND r.is_open");
    expect((await u.call('add_to_cart', { dish_id: other.id })).error.code).toBe('CART_RESTAURANT_CONFLICT');
    expect((await u.call('add_to_cart', { dish_id: 'D0001', quantity: 2, mode: 'set' })).total).toBe(686);
    expect((await u.call('add_to_cart', { dish_id: 'D0001', quantity: 0, mode: 'set' })).items).toEqual([]);
    expect((await u.call('add_to_cart', { dish_id: other.id })).restaurant.id).toBe(other.restaurant_id);
  });
});

describe('confirmation', () => {
  const ready = async (qty = 1, profile = {}) => {
    const u = await evalUser(app, profile);
    await u.call('add_to_cart', { dish_id: 'D0001', quantity: qty });
    return { u, preview: await u.call('preview_order') };
  };
  it('places an order once and only once', async () => {
    const { u, preview } = await ready();
    const done = await u.call('place_order', { confirmation_id: preview.confirmation_id });
    expect(done).toMatchObject({ placed: true, status: 'PLACED', total: 343 });
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error).toMatchObject({ code: 'CONFIRMATION_USED', details: { order_id: done.order_id } });
    expect((await u.call('view_cart')).items).toEqual([]);
  });
  it('survives a double click', async () => {
    const { u, preview } = await ready();
    const tries = await Promise.all(Array.from({ length: 5 }, () => u.call('place_order', { confirmation_id: preview.confirmation_id })));
    expect(tries.filter((t) => t.placed)).toHaveLength(1);
    expect(await u.orders()).toHaveLength(1);
  });
  it('rejects made-up, empty, expired, stale and borrowed ids', async () => {
    const { u, preview } = await ready();
    expect((await u.call('place_order', { confirmation_id: 'cnf_made_up' })).error.code).toBe('CONFIRMATION_INVALID');
    expect((await u.call('place_order', {})).error).toBeTruthy();
    const thief = await evalUser(app);
    await thief.call('add_to_cart', { dish_id: 'D0001' });
    expect((await thief.call('place_order', { confirmation_id: preview.confirmation_id })).error.code).toBe('CONFIRMATION_INVALID');
    await u.call('add_to_cart', { dish_id: 'D0001' });
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error.code).toBe('CONFIRMATION_STALE');
    const again = await u.call('preview_order');
    await app.db.query("UPDATE confirmations SET expires_at=now() - interval '1 second' WHERE user_id=$1", [u.userId]);
    expect((await u.call('place_order', { confirmation_id: again.confirmation_id })).error.code).toBe('CONFIRMATION_EXPIRED');
    expect(await u.orders()).toHaveLength(0);
  });
  it('asks again above ₹2,000 and over budget, but not at exactly ₹2,000 or under', async () => {
    const { u, preview } = await ready(6); // 2058
    expect(preview).toMatchObject({ requires_second_confirmation: true, second_confirmation_reasons: ['HIGH_VALUE'] });
    const first = await u.call('place_order', { confirmation_id: preview.confirmation_id });
    expect(first).toMatchObject({ placed: false, status: 'NEEDS_SECOND_CONFIRMATION' });
    expect(await u.orders()).toHaveLength(0);
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error.code).toBe('CONFIRMATION_USED');
    expect((await u.call('place_order', { confirmation_id: first.confirmation_id })).placed).toBe(true);

    expect((await ready(5)).preview.requires_second_confirmation).toBe(false); // 1715
    expect((await ready(1, { budget: 300 })).preview.second_confirmation_reasons).toEqual(['OVER_BUDGET']);
  });
  it('issues no id above max_total', async () => {
    const u = await evalUser(app);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    const r = await u.call('preview_order', { max_total: 300 });
    expect(r.error.code).toBe('OVER_MAX_TOTAL');
    expect(JSON.stringify(r)).not.toContain('cnf_');
  });
  it('re-checks everything at the last moment', async () => {
    const { u, preview } = await ready();
    await app.db.query("UPDATE restaurants SET is_open=false WHERE id='R001'");
    expect((await u.call('place_order', { confirmation_id: preview.confirmation_id })).error.code).toBe('RESTAURANT_CLOSED');
    await app.db.query("UPDATE restaurants SET is_open=true WHERE id='R001'");
    const { u: v, preview: p2 } = await ready();
    await app.db.query("UPDATE dishes SET allergens='{peanut}' WHERE id='D0001'");
    await app.db.query("UPDATE profiles SET allergens='{peanut}' WHERE user_id=$1", [v.userId]);
    expect((await v.call('place_order', { confirmation_id: p2.confirmation_id })).error.code).toBe('DISH_NOT_ALLOWED');
    await app.db.query("UPDATE dishes SET allergens='{}' WHERE id='D0001'");
  });
});

describe('browse', () => {
  const browse = async (profile: Record<string, unknown>) => {
    const u = await evalUser(app, profile);
    const r = await fetch(`${app.url}/api/browse`, { headers: { Authorization: `Bearer ${u.token}` } });
    return (await r.json()) as { places: { id: string; is_open: boolean; suits: number; total: number; dishes: { name: string }[] }[] };
  };
  it('lists every restaurant in the city, open ones first, with only dishes that suit the user', async () => {
    const { places } = await browse({ diet: 'veg', allergens: ['peanut'] });
    expect(places).toHaveLength(20);
    expect(places.at(-1)!.is_open).toBe(false);
    const names = places.flatMap((p) => p.dishes.map((d) => d.name));
    expect(names).toContain('Masala Dosa');
    expect(names.filter((n) => /bhel|chikki|chicken|egg|mutton|prawn/i.test(n))).toEqual([]);
  });
  it('counts the dishes left out', async () => {
    const [all, strict] = await Promise.all([browse({}), browse({ diet: 'jain', allergens: ['dairy'] })]);
    expect(all.places.every((p) => p.suits === p.total && p.total === 25)).toBe(true);
    expect(strict.places.some((p) => p.suits < p.total)).toBe(true);
  });
  it('is private to a signed-in user', async () => {
    expect((await fetch(`${app.url}/api/browse`)).status).toBe(401);
  });
});

describe('orders', () => {
  const order = async () => {
    const u = await evalUser(app);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    const { confirmation_id } = await u.call('preview_order');
    return { u, id: (await u.call('place_order', { confirmation_id })).order_id as string };
  };
  /** Moves an order, and what already happened to it, into the past. */
  const age = async (id: string, seconds: number) => {
    await app.db.query('UPDATE order_events SET at = at - make_interval(secs => $2) WHERE order_id=$1', [id, seconds]);
    await app.db.query('UPDATE orders SET placed_at = placed_at - make_interval(secs => $2) WHERE id=$1', [id, seconds]);
  };

  it('walks through every stage in order', async () => {
    const { u, id } = await order();
    expect(await u.call('track_order', { order_id: id })).toMatchObject({ status: 'PLACED', can_cancel: true });
    await age(id, 25);
    expect((await u.call('track_order', { order_id: id })).status).toBe('ACCEPTED');
    await age(id, 40);
    expect(await u.call('track_order', { order_id: id })).toMatchObject({ status: 'PREPARING', can_cancel: false });
    expect((await u.call('cancel_order', { order_id: id })).error.code).toBe('CANNOT_CANCEL');
    await age(id, 3600);
    const end = await u.call('track_order');
    expect(end).toMatchObject({ status: 'DELIVERED', eta_minutes: 0 });
    expect(end.timeline.map((e: any) => e.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  });
  it('cancels early and stays cancelled', async () => {
    const { u, id } = await order();
    expect((await u.call('cancel_order', { order_id: id })).status).toBe('CANCELLED');
    await age(id, 3600);
    expect((await u.call('track_order', { order_id: id })).status).toBe('CANCELLED');
  });
  it('hides orders and carts from other users', async () => {
    const { u, id } = await order();
    const other = await evalUser(app);
    expect((await other.call('track_order', { order_id: id })).error.code).toBe('ORDER_NOT_FOUND');
    expect((await other.call('cancel_order', { order_id: id })).error.code).toBe('ORDER_NOT_FOUND');
    expect((await fetch(`${app.url}/api/orders/${id}/stream`, { headers: { Authorization: `Bearer ${other.token}` } })).status).toBe(404);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    expect((await other.call('view_cart')).items).toEqual([]);
  });
});
