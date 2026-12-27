import type { Db, Sql } from '../db.ts';
import { config } from '../config.ts';
import { acceptsOrders, constraintsFor, describeRestaurant, getDish, getRestaurant, type Dish, type Restaurant } from './catalog.ts';
import { AppError } from './errors.ts';
import { checkDish, isLabelled, allergenLabel, type Diet } from './policy.ts';
import type { User } from './users.ts';

export interface AddInput {
  dish_id: string;
  quantity?: number;
  /** add = on top of what is there, set = exactly this many (0 removes the dish). */
  mode?: 'add' | 'set';
  replace_cart?: boolean;
  diet?: Diet;
  avoid_allergens?: string[];
}

/** Row lock. Every cart change and every order placement goes through it, so they cannot interleave. */
export async function lockCart(sql: Sql, userId: string) {
  const [cart] = await sql.query('SELECT restaurant_id,version,extra_diets,extra_allergens FROM carts WHERE user_id=$1 FOR UPDATE', [userId]);
  return cart as { restaurant_id: string | null; version: number; extra_diets: Diet[]; extra_allergens: string[] };
}
export async function emptyCart(sql: Sql, userId: string) {
  await sql.query('DELETE FROM cart_items WHERE user_id=$1', [userId]);
  await sql.query("UPDATE carts SET restaurant_id=NULL,version=version+1,extra_diets='{}',extra_allergens='{}' WHERE user_id=$1", [userId]);
}

export function assertCanOrderFrom(r: Restaurant, user: User) {
  if (!acceptsOrders(r)) throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed and is not taking orders.`, 409, { restaurant_id: r.id });
  if (!describeRestaurant(r, user).delivers_to_user) {
    throw new AppError('OUT_OF_RANGE', `${r.name} is in ${r.city} and does not deliver to ${user.profile.city}.`, 409, { restaurant_id: r.id });
  }
}

export async function addToCart(db: Db, user: User, input: AddInput) {
  const quantity = input.quantity ?? 1;
  const mode = input.mode ?? 'add';
  if (quantity < (mode === 'set' ? 0 : 1)) throw new AppError('BAD_QUANTITY', 'Quantity must be at least 1. Use mode "set" with 0 to remove a dish.');

  await db.tx(async (sql) => {
    const cart = await lockCart(sql, user.id);
    const dish = await getDish(sql, input.dish_id);

    if (mode === 'set' && quantity === 0) {
      const gone = await sql.query('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2 RETURNING dish_id', [user.id, dish.id]);
      if (!gone.length) throw new AppError('NOT_IN_CART', `${dish.name} is not in the cart.`, 404);
      const left = await sql.query('SELECT 1 FROM cart_items WHERE user_id=$1 LIMIT 1', [user.id]);
      if (left.length) await sql.query('UPDATE carts SET version=version+1 WHERE user_id=$1', [user.id]);
      else await emptyCart(sql, user.id);
      return;
    }

    const constraints = await constraintsFor(sql, user, input);
    const reasons = checkDish(dish, constraints);
    if (reasons.length) {
      throw new AppError('DISH_NOT_ALLOWED', `Not added. ${reasons.map((r) => r.message).join('. ')}.`, 422, { dish_id: dish.id, reasons });
    }
    const restaurant = await getRestaurant(sql, dish.restaurant_id);
    assertCanOrderFrom(restaurant, user);

    if (cart.restaurant_id && cart.restaurant_id !== restaurant.id) {
      if (!input.replace_cart) {
        const current = await getRestaurant(sql, cart.restaurant_id);
        throw new AppError(
          'CART_RESTAURANT_CONFLICT',
          `The cart has food from ${current.name}. One order comes from one restaurant. Ask the user, then retry with replace_cart true to start over with ${restaurant.name}.`,
          409,
          { cart_restaurant: current.name, new_restaurant: restaurant.name, dish: { name: dish.name, price: dish.price } },
        );
      }
      await emptyCart(sql, user.id);
    }

    const [existing] = await sql.query('SELECT quantity FROM cart_items WHERE user_id=$1 AND dish_id=$2', [user.id, dish.id]);
    const next = mode === 'set' ? quantity : (existing?.quantity ?? 0) + quantity;
    if (next > config.maxQuantity) throw new AppError('BAD_QUANTITY', `At most ${config.maxQuantity} of one dish per order.`);
    await sql.query('INSERT INTO cart_items (user_id,dish_id,quantity) VALUES ($1,$2,$3) ON CONFLICT (user_id,dish_id) DO UPDATE SET quantity=$3', [user.id, dish.id, next]);
    await sql.query('UPDATE carts SET restaurant_id=$2,version=version+1,extra_diets=$3,extra_allergens=$4 WHERE user_id=$1', [
      user.id,
      restaurant.id,
      constraints.diets.filter((d) => d !== user.profile.diet),
      constraints.allergens.filter((a) => !user.profile.allergens.includes(a)),
    ]);
  });
  return viewCart(db, user);
}

export async function clearCart(db: Db, user: User) {
  await db.tx(async (sql) => {
    await lockCart(sql, user.id);
    await emptyCart(sql, user.id);
  });
  return viewCart(db, user);
}

export async function viewCart(sql: Sql, user: User) {
  const [cart] = await sql.query('SELECT restaurant_id FROM carts WHERE user_id=$1', [user.id]);
  const rows = await sql.query<Dish & { quantity: number }>(
    'SELECT d.*, ci.quantity FROM cart_items ci JOIN dishes d ON d.id=ci.dish_id WHERE ci.user_id=$1 ORDER BY ci.added_at',
    [user.id],
  );
  const constraints = await constraintsFor(sql, user);
  const restaurant = cart?.restaurant_id ? await getRestaurant(sql, cart.restaurant_id) : null;
  const info = restaurant && describeRestaurant(restaurant, user);
  const items = rows.map((d) => ({
    dish_id: d.id, name: d.name, veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens,
    unit_price: d.price, quantity: d.quantity, line_total: d.price * d.quantity,
    // Non-empty only if the profile became stricter after the dish was added.
    problems: checkDish(d, constraints).map((r) => r.message),
  }));
  const total = items.reduce((n, i) => n + i.line_total, 0);
  const budget = user.profile.budget;
  const unverifiable = constraints.allergens.filter((a) => !isLabelled(a));
  return {
    restaurant: info && { id: info.id, name: info.name, cuisine: info.cuisine, is_open: info.is_open },
    items,
    item_count: items.reduce((n, i) => n + i.quantity, 0),
    total,
    currency: 'INR' as const,
    prep_minutes: rows.length ? Math.max(...rows.map((d) => d.prep_minutes)) : 0,
    travel_minutes: info?.travel_minutes ?? 0,
    // Dishes cook in parallel, so the slowest one sets the time.
    eta_minutes: rows.length && info ? Math.max(...rows.map((d) => d.prep_minutes)) + info.travel_minutes : 0,
    budget: { limit: budget, over_by: budget ? Math.max(0, total - budget) : 0 },
    warnings: unverifiable.map((a) => `Restaurants do not label ${allergenLabel(a)}. Dishes were only checked by name.`),
  };
}
export type CartView = Awaited<ReturnType<typeof viewCart>>;
