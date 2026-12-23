import { randomBytes } from 'node:crypto';
import type { Db } from '../db.ts';
import { addToCart, viewCart } from './cart.ts';
import { getMenu } from './catalog.ts';
import { AppError } from './errors.ts';
import { getUser, type User } from './users.ts';

/**
 * Group orders. A friend with the link can add dishes to the host's cart and nothing else: no removing, no
 * previewing, no ordering, no view of the host's address or budget. Every addition goes through addToCart as the
 * host, so the host's diet and allergens apply, and it bumps the cart version, so a preview the host already saw
 * can no longer be confirmed. Nobody can slip a dish into an order after the host said what it should be.
 */
const TTL_MS = 3 * 3_600_000;
const MAX_LINES = 30;

export async function openGroup(db: Db, user: User) {
  const cart = await viewCart(db, user);
  if (!cart.restaurant) throw new AppError('CART_EMPTY', 'Add one dish first, so your friends know which restaurant to order from.', 409);
  const token = randomBytes(18).toString('base64url');
  const expires_at = new Date(Date.now() + TTL_MS).toISOString();
  await db.query('INSERT INTO group_links (user_id,token,expires_at) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET token=$2,expires_at=$3', [user.id, token, expires_at]);
  return { token, expires_at };
}
export async function activeGroup(db: Db, userId: string) {
  const [g] = await db.query('SELECT token,expires_at FROM group_links WHERE user_id=$1 AND expires_at>now()', [userId]);
  return g ? { token: g.token as string, expires_at: new Date(g.expires_at).toISOString() } : null;
}
export const closeGroup = (db: Db, userId: string) => db.query('DELETE FROM group_links WHERE user_id=$1', [userId]);

async function hostOf(db: Db, token: string): Promise<User> {
  const [g] = await db.query('SELECT user_id FROM group_links WHERE token=$1 AND expires_at>now()', [token]);
  if (!g) throw new AppError('GROUP_CLOSED', 'This group order is closed. Ask your friend for a new link.', 404);
  return getUser(db, g.user_id);
}

/** Who added what. Kept out of viewCart on purpose: guest names are free text and must not reach a model. */
export async function contributors(db: Db, userId: string): Promise<Record<string, string[]>> {
  const rows = await db.query('SELECT dish_id,added_by FROM cart_items WHERE user_id=$1', [userId]);
  return Object.fromEntries(rows.filter((r) => r.added_by.length).map((r) => [r.dish_id, r.added_by]));
}

export async function guestView(db: Db, token: string) {
  const host = await hostOf(db, token);
  const cart = await viewCart(db, host);
  const names = await contributors(db, host.id);
  const menu = cart.restaurant ? await getMenu(db, host, cart.restaurant.id) : null;
  return {
    host: host.name.split(' ')[0]!,
    restaurant: cart.restaurant,
    items: cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, veg_type: i.veg_type, quantity: i.quantity, unit_price: i.unit_price, added_by: names[i.dish_id] ?? [] })),
    total: cart.total,
    dishes: menu ? menu.dishes.filter((d) => d.allowed_for_user).map(({ id, name, veg_type, spice_level, allergens, price, rating }) => ({ id, name, veg_type, spice_level, allergens, price, rating })) : [],
  };
}

export async function guestAdd(db: Db, token: string, input: { name: string; dish_id: string; quantity: number }) {
  const host = await hostOf(db, token);
  const cart = await viewCart(db, host);
  if (!cart.restaurant) throw new AppError('CART_EMPTY', `${host.name.split(' ')[0]}'s cart is empty right now. Try again in a minute.`, 409);
  if (cart.items.length >= MAX_LINES) throw new AppError('CART_FULL', 'This cart is full.', 409);
  await addToCart(db, host, { dish_id: input.dish_id, quantity: input.quantity }); // refuses other restaurants and unsafe dishes
  await db.query('UPDATE cart_items SET added_by=array_append(added_by,$3) WHERE user_id=$1 AND dish_id=$2 AND NOT ($3 = ANY(added_by)) AND cardinality(added_by) < 10', [
    host.id, input.dish_id.trim().toUpperCase(), input.name,
  ]);
  return guestView(db, token);
}
