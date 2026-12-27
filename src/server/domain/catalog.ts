import type { Sql } from '../db.ts';
import { config } from '../config.ts';
import { AppError } from './errors.ts';
import { DELIVERY_RADIUS_KM, distanceKm, isWithinHours, normaliseCity, travelMinutes } from './geo.ts';
import { checkDish, mergeConstraints, normaliseAllergens, type Constraints, type Diet, type VegType } from './policy.ts';
import type { User } from './users.ts';

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: VegType; jain_friendly: boolean; spice_level: number;
  allergens: string[]; price: number; prep_minutes: number; rating: number;
}

const R_COLS = 'id,name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band';
const D_COLS = 'id,restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,price,prep_minutes,rating';

export async function getRestaurant(sql: Sql, id: string): Promise<Restaurant> {
  const [r] = await sql.query<Restaurant>(`SELECT ${R_COLS} FROM restaurants WHERE id=$1`, [id.trim().toUpperCase()]);
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant has the id ${id}.`, 404);
  return r;
}
export async function getDish(sql: Sql, id: string): Promise<Dish> {
  const [d] = await sql.query<Dish>(`SELECT ${D_COLS} FROM dishes WHERE id=$1`, [id.trim().toUpperCase()]);
  if (!d) throw new AppError('DISH_NOT_FOUND', `No dish has the id ${id}.`, 404);
  return d;
}

export const acceptsOrders = (r: Restaurant) => r.is_open && (!config.enforceOpenHours || isWithinHours(r.open_hours));

/** The profile's rules plus any stricter rules stated for this order. Extras can never loosen the profile. */
export async function constraintsFor(sql: Sql, user: User, extra?: { diet?: Diet; avoid_allergens?: string[] }): Promise<Constraints> {
  const [cart] = await sql.query('SELECT extra_diets,extra_allergens FROM carts WHERE user_id=$1', [user.id]);
  return mergeConstraints(
    { diets: [user.profile.diet], allergens: user.profile.allergens },
    { diets: cart?.extra_diets ?? [], allergens: cart?.extra_allergens ?? [] },
    { diets: extra?.diet ? [extra.diet] : [], allergens: normaliseAllergens(extra?.avoid_allergens ?? []) },
  );
}

export function describeRestaurant(r: Restaurant, user: User) {
  const km = distanceKm(r, user.profile);
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description,
    rating: r.rating, price_band: r.price_band, open_hours: r.open_hours, is_open: acceptsOrders(r),
    distance_km: Math.round(km * 10) / 10,
    travel_minutes: travelMinutes(r, user.profile),
    delivers_to_user: r.city === user.profile.city && km <= DELIVERY_RADIUS_KM,
  };
}

export interface SearchInput {
  query?: string; city?: string; cuisine?: string; diet?: Diet; avoid_allergens?: string[];
  max_price?: number; min_rating?: number; max_eta_minutes?: number; min_spice?: number; max_spice?: number;
  include_closed?: boolean; sort_by?: 'relevance' | 'rating' | 'eta' | 'price'; limit?: number;
}

// Words that describe a craving, not a dish. They must not count as text to match on.
const NOISE = new Set(
  ('a an the and or with without for of in on to me my i we us some something anything any food dish dishes meal meals lunch dinner breakfast snack ' +
   'restaurant restaurants order get want please good nice best tasty popular top recommended cheap budget fast quick veg vegetarian nonveg non jain ' +
   'eggetarian friendly free light near nearby from two one').split(' '),
);
const SPICY = new Set(['spicy', 'hot', 'fiery', 'teekha', 'tikha']);
const MILD = new Set(['mild', 'bland']);
const SYNONYMS: Record<string, string> = {
  shrimp: 'prawn', jhinga: 'prawn', murgh: 'chicken', anda: 'egg', gosht: 'mutton', lamb: 'mutton', sweet: 'dessert', mithai: 'dessert',
  veggie: 'veg', briyani: 'biryani', biriyani: 'biryani', noodle: 'noodles', chaap: 'chaat', chat: 'chaat', panipuri: 'pani', golgappa: 'pani',
};
export const singular = (w: string) => (w === 'noodles' || w === 'sprouts' ? w : w === 'brownies' ? 'brownie' : w.replace(/ies$/, 'y').replace(/([^su])s$/, '$1'));

/** Dish, ingredient and cuisine words in the catalogue. Used to tell dishes from talk and to fix typos. */
export const FOOD = new Set(
  ('aloo paratha bhel puri butter chicken chettinad kathi roll chilli paneer chocolate brownie chole bhature crab masala dabeli dal makhani egg biryani fried rice fish fry ' +
   'fruit custard grilled bowl gulab jamun hyderabadi idli sambar jeera kadai kung pao lemon dosa medu vada millet khichdi mutton mysore tikka salad pani pav bhaji peanut chikki ' +
   'prawn curry quinoa rasmalai rava upma rogan josh schezwan sprouts chaat hakka noodles manchurian thali coastal dum ' +
   'chinese dessert seafood healthy south north indian street').split(' '),
);

// Real words one letter away from a food word. Everything else that close is treated as a typo.
const NOT_TYPOS = new Set('better bitter tried friend friends hurry carry curly melon mouth worth forth month sheet wealthy'.split(' '));

/** "chiken" becomes "chicken". One slip for words of 5 letters or more, two from 8 letters. */
export function fixTypo(word: string): string {
  if (word.length < 5 || FOOD.has(word) || NOT_TYPOS.has(word)) return word;
  const limit = word.length >= 8 ? 2 : 1;
  let best = word, bestDistance = limit + 1;
  for (const f of FOOD) {
    if (f.length < 5 || Math.abs(f.length - word.length) > limit) continue;
    const d = editDistance(word, f);
    if (d < bestDistance) [best, bestDistance] = [f, d];
  }
  return best;
}
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

export function queryTerms(query: string) {
  const words = query.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const terms: string[] = [];
  let spicy = false, mild = false;
  for (const w of words) {
    if (SPICY.has(w)) spicy = true;
    else if (MILD.has(w)) mild = true;
    else if (!NOISE.has(w)) terms.push(SYNONYMS[singular(w)] ?? fixTypo(singular(w)));
  }
  return { terms, spicy, mild };
}

export async function searchRestaurants(sql: Sql, user: User, input: SearchInput) {
  const city = input.city ? normaliseCity(input.city) : user.profile.city;
  const constraints = await constraintsFor(sql, user, input);
  const { terms, spicy, mild } = queryTerms(input.query ?? '');
  const minSpice = input.min_spice ?? (spicy ? 3 : 0);
  const maxSpice = input.max_spice ?? (mild ? 1 : 5);
  const dishFilters = terms.length > 0 || input.max_price != null || input.max_eta_minutes != null || minSpice > 0 || maxSpice < 5;

  const restaurants = await sql.query<Restaurant>(
    `SELECT ${R_COLS} FROM restaurants WHERE city=$1 AND ($2::text IS NULL OR lower(cuisine)=lower($2)) AND rating >= $3`,
    [city, input.cuisine ?? null, (input.min_rating ?? 0) - 1e-4], // rating is a 4-byte float
  );
  const dishes = await sql.query<Dish>(
    `SELECT ${D_COLS} FROM dishes WHERE restaurant_id = ANY($1) AND price <= $2 AND spice_level BETWEEN $3 AND $4`,
    [restaurants.map((r) => r.id), input.max_price ?? 1_000_000, minSpice, maxSpice],
  );
  const byRestaurant = Map.groupBy(dishes, (d) => d.restaurant_id);

  // A query can name a restaurant ("Dosa Junction 7") or a dish ("dosa"). Names like "Dosa Junction" sell desserts,
  // so a restaurant name only counts when it carries its number, or when no dish matches at all.
  const nameTokens = (r: Restaurant) => r.name.toLowerCase().split(/[^a-z0-9]+/).map(singular);
  // Compared with the words as typed: synonyms would turn "Sweet Co 111" into "dessert co 111".
  const typed = (input.query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(singular);
  // "dosa" alone is a craving. It must not match Dosa Junction, which may sell only desserts.
  const namesRestaurant = (r: Restaurant) => typed.some((t) => !FOOD.has(t)) && typed.every((t) => nameTokens(r).includes(t));
  const byName = typed.some((t) => /^\d+$/.test(t)) ? restaurants.filter(namesRestaurant) : [];
  const dishHas = (r: Restaurant, d: Dish, t: string) =>
    d.name.toLowerCase().split(/[^a-z0-9]+/).map(singular).includes(t) || r.cuisine.toLowerCase().split(' ').map(singular).includes(t);

  type Matcher = (r: Restaurant, d: Dish) => boolean;
  const matchers: [string, Matcher][] = byName.length
    ? [['restaurant', (r) => byName.includes(r)]]
    : [
        ['exact', (r, d) => terms.every((t) => dishHas(r, d, t))],
        ['restaurant', (r) => namesRestaurant(r)],
        ['partial', (r, d) => terms.some((t) => dishHas(r, d, t))],
      ];
  const infoOf = new Map(restaurants.map((r) => [r.id, describeRestaurant(r, user)]));
  const fits = (r: Restaurant, d: Dish) => input.max_eta_minutes == null || d.prep_minutes + infoOf.get(r.id)!.travel_minutes <= input.max_eta_minutes;
  const found = matchers.find(([, m]) => restaurants.some((r) => byRestaurant.get(r.id)?.some((d) => m(r, d))));
  const [matchType, matches] = found ?? ['none', () => false];

  const hits = [];
  const blocked = new Map<string, { name: string; cuisine: string; reasons: string[] }>();
  let closed = 0;
  for (const r of restaurants) {
    const info = infoOf.get(r.id)!;
    const allowed = [];
    for (const d of byRestaurant.get(r.id) ?? []) {
      if (!matches(r, d) || !fits(r, d)) continue;
      const reasons = checkDish(d, constraints);
      if (reasons.length) {
        const base = d.name.replace(/ \((Combo|Large|Regular|Special)\)$/, '');
        blocked.set(base, { name: base, cuisine: r.cuisine, reasons: reasons.map((x) => x.message.replace(d.name, base)) });
      } else {
        allowed.push({ ...d, eta_minutes: d.prep_minutes + info.travel_minutes });
      }
    }
    if (allowed.length === 0) continue; // nothing here this user can eat
    if (!info.is_open) { closed++; if (!input.include_closed) continue; }
    allowed.sort(sorter(input.sort_by));
    hits.push({ ...info, fastest_eta_minutes: Math.min(...allowed.map((m) => m.eta_minutes)), matching_dish_count: allowed.length, matching_dishes: allowed });
  }

  hits.sort((a, b) => {
    const [x, y] = [a.matching_dishes[0]!, b.matching_dishes[0]!];
    switch (input.sort_by) {
      case 'rating': return b.rating - a.rating;
      case 'eta': return a.fastest_eta_minutes - b.fastest_eta_minutes;
      case 'price': return x.price - y.price;
      default: return b.rating + y.rating - (a.rating + x.rating);
    }
  });
  const limit = input.limit ?? 5;
  const cuisines = await sql.query<{ cuisine: string }>('SELECT DISTINCT cuisine FROM restaurants WHERE city=$1 ORDER BY cuisine', [city]);
  return {
    city,
    /** Not every city has every cuisine (Hyderabad has no Chinese), so say what exists. */
    cuisines_in_city: cuisines.map((c) => c.cuisine),
    match: matchType as 'exact' | 'restaurant' | 'partial' | 'none',
    applied_rules: { diet: constraints.diets, avoiding_allergens: constraints.allergens },
    total_restaurants: hits.length,
    restaurants: hits.slice(0, limit).map((h) => ({ ...h, matching_dishes: h.matching_dishes.slice(0, 5) })),
    closed_restaurants_hidden: input.include_closed ? 0 : closed,
    /** Dishes that fit the words but not the person. Lets an agent explain a refusal instead of guessing. */
    blocked_matches: dishFilters || input.cuisine ? [...blocked.values()].slice(0, 5) : [],
  };
}

function sorter(by: SearchInput['sort_by']) {
  type D = Dish & { eta_minutes: number };
  if (by === 'price') return (a: D, b: D) => a.price - b.price || b.rating - a.rating;
  if (by === 'eta') return (a: D, b: D) => a.eta_minutes - b.eta_minutes || b.rating - a.rating;
  return (a: D, b: D) => b.rating - a.rating || a.price - b.price;
}

const SIZES = / \((Combo|Large|Regular|Special)\)$/;
export const baseName = (dish: string) => dish.replace(SIZES, '');

/** The browse screen: every restaurant that delivers here, described only by the dishes this person can eat. */
export async function browse(sql: Sql, user: User) {
  const constraints = await constraintsFor(sql, user);
  const restaurants = await sql.query<Restaurant>(`SELECT ${R_COLS} FROM restaurants WHERE city=$1`, [user.profile.city]);
  const dishes = Map.groupBy(await sql.query<Dish>(`SELECT ${D_COLS} FROM dishes WHERE restaurant_id = ANY($1)`, [restaurants.map((r) => r.id)]), (d) => d.restaurant_id);
  const places = restaurants.flatMap((r) => {
    const info = describeRestaurant(r, user);
    const mine = (dishes.get(r.id) ?? []).filter((d) => checkDish(d, constraints).length === 0);
    if (!info.delivers_to_user || !mine.length) return [];
    const cheapest = new Map<string, number>();
    for (const d of mine) cheapest.set(baseName(d.name), Math.min(d.price, cheapest.get(baseName(d.name)) ?? Infinity));
    return [{
      id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, price_band: r.price_band, open_hours: r.open_hours, is_open: info.is_open, distance_km: info.distance_km,
      eta_minutes: Math.min(...mine.map((d) => d.prep_minutes)) + info.travel_minutes, suits: mine.length, total: dishes.get(r.id)!.length,
      dishes: [...cheapest].map(([name, from]) => ({ name, from })),
    }];
  });
  return { city: user.profile.city, places: places.sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating) };
}

export async function getMenu(sql: Sql, user: User, restaurantId: string, extra?: { diet?: Diet; avoid_allergens?: string[] }) {
  const r = await getRestaurant(sql, restaurantId);
  const info = describeRestaurant(r, user);
  const constraints = await constraintsFor(sql, user, extra);
  const dishes = await sql.query<Dish>(`SELECT ${D_COLS} FROM dishes WHERE restaurant_id=$1 ORDER BY id`, [r.id]);
  return {
    restaurant: info,
    applied_rules: { diet: constraints.diets, avoiding_allergens: constraints.allergens },
    dishes: dishes.map((d) => {
      const reasons = checkDish(d, constraints);
      return { ...d, eta_minutes: d.prep_minutes + info.travel_minutes, allowed_for_user: reasons.length === 0, blocked_reasons: reasons.map((x) => x.message) };
    }),
  };
}
