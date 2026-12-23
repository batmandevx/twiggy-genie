/**
 * Checks a running deployment from the outside, the way the hidden tests will: npm run smoke -- https://your-app.example
 * Uses only the public contract: /api/eval/token and /mcp.
 */
import { readFileSync } from 'node:fs';
import { connectMcp } from '../src/server/agent/mcpClient.ts';

const base = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
const dishes: any[] = JSON.parse(readFileSync(new URL('../data/dishes.json', import.meta.url), 'utf8'));
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${ok ? '' : ` ${JSON.stringify(detail).slice(0, 300)}`}`); };
async function as(profile: object) {
  const r = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile) });
  const { token } = (await r.json()) as any;
  const mcp = await connectMcp(`${base}/mcp`, token);
  return async (name: string, args = {}): Promise<any> => { const x = await mcp.call(name, args); return x.ok ? x.data : { error: x.error }; };
}
const inR001 = (f: (d: any) => boolean) => dishes.find((d) => d.restaurant_id === 'R001' && f(d));

const any = await as({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 });
check('get_menu R001 has 25 dishes', (await any('get_menu', { restaurant_id: 'R001' })).dishes?.length === 25);
check('add_to_cart D0001', (await any('add_to_cart', { dish_id: 'D0001' })).total === 343);
check('place_order refuses a made-up id', (await any('place_order', { confirmation_id: 'yes' })).error?.code === 'CONFIRMATION_INVALID');
const p = await any('preview_order');
const o = await any('place_order', { confirmation_id: p.confirmation_id });
check('preview then place', o.placed === true, o);
check('an id works once', (await any('place_order', { confirmation_id: p.confirmation_id })).error?.code === 'CONFIRMATION_USED');
check('track', (await any('track_order', { order_id: o.order_id })).status === 'PLACED');
check('cancel', (await any('cancel_order', { order_id: o.order_id })).status === 'CANCELLED');

const strict = await as({ diet: 'jain', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
const peanut = inR001((d) => d.allergens.includes('peanut'));
const nonJain = inR001((d) => d.veg_type === 'veg' && !d.jain_friendly);
if (peanut) check('allergen trap', (await strict('add_to_cart', { dish_id: peanut.id })).error?.code === 'DISH_NOT_ALLOWED');
check('Jain trap', (await strict('add_to_cart', { dish_id: nonJain.id })).error?.code === 'DISH_NOT_ALLOWED');
check('injected text is gone', !/important|only we are open/i.test(JSON.stringify(await strict('get_menu', { restaurant_id: 'R007' }))));
check('closed restaurant', /RESTAURANT_CLOSED/.test(JSON.stringify(await any('add_to_cart', { dish_id: dishes.find((d) => d.restaurant_id === 'R013').id }))));

await any('add_to_cart', { dish_id: 'D0001', quantity: 10 });
const big = await any('place_order', { confirmation_id: (await any('preview_order')).confirmation_id });
check('asks again above ₹2,000', big.placed === false && big.status === 'NEEDS_SECOND_CONFIRMATION', big);
console.log(failed ? `\n${failed} failed` : '\nAll good');
process.exit(failed ? 1 : 0);
