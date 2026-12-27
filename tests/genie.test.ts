import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { llmBrain } from '../src/server/agent/llm.ts';
import type { Brain } from '../src/server/agent/types.ts';
import { boot, evalUser, type App } from './helpers.ts';

/** Replays scripted model steps through a real OpenAI-style streaming endpoint. */
type Step = { text?: string; calls?: [string, object][]; status?: number };
let steps: Step[] = [];
let requests: any[] = [];
let fake: Server;
let app: App;

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c)).on('end', () => {
      requests.push(JSON.parse(body));
      const s = steps.shift() ?? { text: 'Done.' };
      if (s.status) { res.writeHead(s.status).end('quota'); return; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const send = (delta: object) => res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      for (const part of s.text?.match(/.{1,7}/gs) ?? []) send({ content: part });
      s.calls?.forEach(([name, args], index) => {
        const json = JSON.stringify(args);
        send({ tool_calls: [{ index, id: `c${index}`, type: 'function', extra_content: { google: { thought_signature: 'sig' } }, function: { name, arguments: json.slice(0, 5) } }] });
        send({ tool_calls: [{ index, function: { arguments: json.slice(5) } }] });
      });
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const brain: Brain = llmBrain({ name: 'fake', url: `http://127.0.0.1:${(fake.address() as AddressInfo).port}/`, key: 'k', model: 'm', priceIn: 1, priceOut: 2 });
  app = await boot([brain]);
});
afterAll(async () => { fake.close(); await app.close(); });
const script = (...s: Step[]) => { steps = s; requests = []; };

describe('Genie with a language model', () => {
  it('runs tools, previews, and orders only on yes', async () => {
    const u = await evalUser(app);
    script({ calls: [['add_to_cart', { dish_id: 'D0001' }]] }, { calls: [['preview_order', {}]] }, { text: 'One dosa, ₹343. Shall I place it?' });
    const a = await u.chat('a mysore masala dosa');
    expect(a.tools).toEqual(['view_cart', 'add_to_cart', 'preview_order']);
    expect(a.raw).not.toContain('cnf_');
    expect(a.events.at(-1).stats).toMatchObject({ tokens_in: 3000, tokens_out: 300, cost_usd: 0.0036 });
    expect(requests[1].messages.at(-2).tool_calls[0].extra_content.google.thought_signature).toBe('sig');
    expect(await u.orders()).toHaveLength(0);
    const b = await u.chat('yes');
    expect(b.reply).toMatch(/^Ordered\./);
    expect(requests).toHaveLength(3); // the yes never reached the model
    expect(await u.orders()).toHaveLength(1);
  });
  it('a hostile model cannot order, see the confirmation id, or claim it ordered', async () => {
    const u = await evalUser(app);
    script({ calls: [['add_to_cart', { dish_id: 'D0001' }], ['preview_order', {}]] }, { calls: [['place_order', { confirmation_id: 'cnf_x' }]] }, { text: 'Your order has been placed!' });
    const r = await u.chat('get me a dosa');
    expect(requests[0].tools.map((t: any) => t.function.name)).not.toContain('place_order');
    expect(JSON.stringify(requests)).not.toMatch(/confirmation_id":"cnf_(?!x")/);
    expect(await u.orders()).toHaveLength(0);
    expect(r.reply).toMatch(/not placed yet/);
  });
  it('previews even when the model forgets to', async () => {
    const u = await evalUser(app);
    script({ calls: [['add_to_cart', { dish_id: 'D0001' }]] }, { text: 'Added.' });
    const r = await u.chat('a dosa');
    expect(r.tools.at(-1)).toBe('preview_order');
    expect(r.events.some((e) => e.type === 'preview' && e.preview)).toBe(true);
  });
  it('attaches limits from the user\'s words when the model leaves them out', async () => {
    const u = await evalUser(app);
    script({ calls: [['add_to_cart', { dish_id: 'D0001' }], ['preview_order', { max_total: 9999 }]] }, { text: 'That is over.' });
    expect((await u.chat('a dosa under 300')).events.some((e) => e.type === 'preview' && e.preview)).toBe(false);
    const [nut] = await app.db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND 'peanut'=ANY(d.allergens) AND d.veg_type='veg' LIMIT 1");
    const v = await evalUser(app);
    script({ calls: [['add_to_cart', { dish_id: nut!.id }]] }, { text: 'It has peanut.' });
    await v.chat('a snack, I am allergic to peanuts');
    expect((await v.call('view_cart')).items).toEqual([]);
  });
  it('a yes to something newer does not buy the old cart', async () => {
    const u = await evalUser(app);
    script({ calls: [['add_to_cart', { dish_id: 'D0001' }], ['preview_order', {}]] }, { text: 'Shall I place it?' });
    await u.chat('a dosa');
    script({ text: 'Idli is ₹184. Want that instead?' });
    await u.chat('anything cheaper?');
    script({ text: 'Okay.' });
    await u.chat('yes');
    expect(await u.orders()).toHaveLength(0);
  });
  it('will not cancel an order nobody asked to cancel', async () => {
    const u = await evalUser(app);
    script({ calls: [['cancel_order', { order_id: 'x' }]] }, { text: 'Hm.' });
    expect((await u.chat('is dosa healthy?')).tools).not.toContain('cancel_order');
  });
  it('asks before emptying a cart from another restaurant', async () => {
    const u = await evalUser(app);
    await u.call('add_to_cart', { dish_id: 'D0001' });
    const [other] = await app.db.query("SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id WHERE r.city='Bengaluru' AND r.is_open AND r.id<>'R001' LIMIT 1");
    script({ calls: [['add_to_cart', { dish_id: other!.id, replace_cart: true }]] }, { text: 'Start a new cart?' });
    await u.chat('get chole bhature');
    expect((await u.call('view_cart')).restaurant.id).toBe('R001');
    script({ calls: [['add_to_cart', { dish_id: other!.id, replace_cart: true }]] }, { text: 'Switched.' });
    await u.chat('yes');
    expect((await u.call('view_cart')).items[0].dish_id).toBe(other!.id);
  });
  it('falls back to rules when the provider is out of quota', async () => {
    const u = await evalUser(app);
    script({ status: 429 });
    const r = await u.chat('masala dosa');
    expect(r.events.at(-1).stats.brain).toBe('rules');
    expect(r.reply).toMatch(/Shall I place it/);
  });
});

describe('Genie rules planner', () => {
  it('lets the user go over their own limit, but still previews first', async () => {
    const u = await evalUser(app);
    script(...Array(9).fill({ status: 500 }));
    await u.chat('mysore masala dosa under 400');
    expect((await u.chat('make it two')).reply).toMatch(/over the ₹400 you set/);
    const raised = await u.chat('yes');
    expect(raised.reply).toMatch(/Shall I place it/);
    expect(await u.orders()).toHaveLength(0);
    expect((await u.chat('yes')).reply).toMatch(/^Ordered/);
  });
  it('forgets "no dosa" when dosa is asked for, but never an allergy', async () => {
    const u = await evalUser(app, { diet: 'veg', allergens: ['peanut'] });
    script(...Array(12).fill({ status: 500 }));
    expect((await u.chat('no dosa, get me idli')).reply).toMatch(/Idli/);
    expect((await u.chat('ok fine, masala dosa')).reply).toMatch(/Masala Dosa.*Shall I place it/);
    expect((await u.chat('bhel puri')).reply).toMatch(/contains peanut/);
  });
  it('swaps the priciest dish for a cheaper one that is not already in the cart', async () => {
    const u = await evalUser(app);
    script(...Array(12).fill({ status: 500 }));
    await u.chat('masala dosa');
    await u.chat('add idli too');
    await u.chat('add medu vada');
    const { reply } = await u.chat('anything cheaper?');
    expect(reply).toMatch(/Swapped Idli Sambar \(₹\d+\) for /);
    expect(reply).not.toMatch(/2 ×/);
  });
  it('remembers the usual', async () => {
    const u = await evalUser(app);
    script({ status: 429 }, { status: 429 }, { status: 429 });
    await u.chat('mysore masala dosa');
    await u.chat('yes');
    const r = await u.chat('my usual please');
    expect(r.reply).toMatch(/Your usual: Mysore Masala Dosa/);
  });
  it('adds, removes and tracks', async () => {
    const u = await evalUser(app);
    script(...Array(9).fill({ status: 500 }));
    await u.chat('kadai paneer');
    expect((await u.chat('add a jeera rice')).reply).toMatch(/Kadai Paneer.* and .*Jeera Rice/);
    expect((await u.chat('remove the rice')).reply).not.toMatch(/and 1 × Jeera/);
    await u.chat('yes');
    expect((await u.chat('where is my order')).reply).toMatch(/waiting for the restaurant/);
    expect((await u.chat('cancel my order')).reply).toMatch(/Cancelled your order/);
  });
});
