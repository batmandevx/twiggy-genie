/**
 * Is the dataset loaded faithfully, and are the diet and allergy decisions right for every dish?
 * Reads all 120 menus through the public MCP endpoint, compares each field with the files in data/, then works out from
 * the raw labels, without the app's policy code, what four strict profiles may eat.   npm run check-data -- https://your-app
 */
import { readFileSync } from 'node:fs';
import { connectMcp } from '../src/server/agent/mcpClient.ts';

const base = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
const load = (f: string): any[] => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
const restaurants = load('restaurants.json'), dishes = Map.groupBy(load('dishes.json'), (d) => d.restaurant_id as string);
const profiles = [
  { diet: 'veg', allergens: ['peanut'] }, { diet: 'jain', allergens: ['dairy'] },
  { diet: 'eggetarian', allergens: ['gluten', 'soy'] }, { diet: 'nonveg', allergens: ['shellfish', 'tree_nut', 'egg'] },
];
const suits = (d: any, p: { diet: string; allergens: string[] }) =>
  ({ veg: d.veg_type === 'veg', jain: d.veg_type === 'veg' && d.jain_friendly, eggetarian: d.veg_type !== 'nonveg', nonveg: true })[p.diet] && !p.allergens.some((a) => d.allergens.includes(a));
const same = (a: unknown, b: unknown) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-4 : JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);

const count = { restaurants: 0, dishes: 0, wrong_fields: 0, decisions: 0, unsafe_allowed: 0, stricter_than_labels: 0 };
for (const [n, profile] of profiles.entries()) {
  const r = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...profile, city: 'Bengaluru', budget: 5000 }) });
  const mcp = await connectMcp(`${base}/mcp`, ((await r.json()) as any).token);
  for (const place of restaurants) {
    const menu = await mcp.call('get_menu', { restaurant_id: place.id });
    if (!menu.ok) throw new Error(`${place.id}: ${menu.error.message}`);
    const shown = new Map<string, any>(menu.data.dishes.map((d: any) => [d.id, d]));
    if (n === 0) {
      count.restaurants++;
      for (const f of ['name', 'city', 'cuisine', 'rating', 'is_open', 'open_hours', 'price_band']) if (!same(menu.data.restaurant[f], place[f])) { count.wrong_fields++; console.log(place.id, f, menu.data.restaurant[f], place[f]); }
    }
    for (const d of dishes.get(place.id)!) {
      const got = shown.get(d.id);
      if (!got) { count.wrong_fields++; console.log(d.id, 'missing'); continue; }
      if (n === 0) {
        count.dishes++;
        for (const f of ['name', 'veg_type', 'spice_level', 'allergens', 'price', 'prep_minutes', 'rating']) if (!same(got[f], d[f])) { count.wrong_fields++; console.log(d.id, f, got[f], d[f]); }
      }
      count.decisions++;
      if (got.allowed_for_user && !suits(d, profile)) { count.unsafe_allowed++; console.log('UNSAFE', d.id, d.name, profile); }
      if (!got.allowed_for_user && suits(d, profile)) { if (count.stricter_than_labels++ < 3) console.log('stricter than the label:', d.id, d.name, got.blocked_reasons.join('; ')); }
    }
  }
  await mcp.close();
}
console.log(count);
process.exit(count.wrong_fields || count.unsafe_allowed ? 1 : 0);
