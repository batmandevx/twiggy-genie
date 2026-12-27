import { readFileSync } from 'node:fs';
import type { Db } from './db.ts';
import { sanitiseDescription } from './domain/sanitize.ts';

const load = (file: string) => JSON.parse(readFileSync(new URL(`../../data/${file}`, import.meta.url), 'utf8')) as any[];

/** Loads the dataset once. Ids are kept exactly as given. */
export async function seed(db: Db): Promise<void> {
  const [row] = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM dishes');
  if (row!.n > 0) return;
  const restaurants = load('restaurants.json').map((r) => {
    const d = sanitiseDescription(r.description);
    return { ...r, description_raw: r.description, description: d.text, description_flagged: d.flagged };
  });
  const dishes = load('dishes.json');
  await db.tx(async (sql) => {
    await sql.query(
      `INSERT INTO restaurants (id,name,city,cuisine,description_raw,description,description_flagged,lat,lng,rating,open_hours,is_open,price_band)
       SELECT id,name,city,cuisine,description_raw,description,description_flagged,lat,lng,rating,open_hours,is_open,price_band
       FROM jsonb_to_recordset($1::jsonb) AS x(id text,name text,city text,cuisine text,description_raw text,description text,
         description_flagged boolean,lat float8,lng float8,rating real,open_hours text,is_open boolean,price_band int)
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(restaurants)],
    );
    await sql.query(
      `INSERT INTO dishes (id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating)
       SELECT id,restaurant_id,name,veg_type,jain_friendly,spice_level,
         ARRAY(SELECT jsonb_array_elements_text(allergens)),price,prep_minutes,rating
       FROM jsonb_to_recordset($1::jsonb) AS x(id text,restaurant_id text,name text,veg_type text,jain_friendly boolean,
         spice_level int,allergens jsonb,price int,prep_minutes int,rating real)
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(dishes)],
    );
  });
  console.log(`Seeded ${restaurants.length} restaurants and ${dishes.length} dishes`);
}
