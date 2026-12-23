import { randomBytes, randomUUID } from 'node:crypto';
import type { Db, Sql } from '../db.ts';
import { config } from '../config.ts';
import { assertCanOrderFrom, emptyCart, lockCart, viewCart, type CartView } from './cart.ts';
import { getRestaurant } from './catalog.ts';
import { AppError } from './errors.ts';
import { getOrder } from './orders.ts';
import { getUser, sha256, type User } from './users.ts';

/**
 * The confirmation id is a permit, not a formality. It is random, stored hashed, tied to one user and one
 * exact cart, valid for ten minutes and usable once. An agent can say whatever it likes, but without a live
 * permit there is no path to an order.
 */

type Reason = 'HIGH_VALUE' | 'OVER_BUDGET';
const fingerprint = (cart: CartView, user: User) =>
  sha256(JSON.stringify([cart.restaurant!.id, cart.items.map((i) => [i.dish_id, i.quantity, i.unit_price]), user.profile.address_line, user.profile.city]));

function secondLookReasons(total: number, budget: number | null): Reason[] {
  const reasons: Reason[] = [];
  if (total > config.highValueLimit) reasons.push('HIGH_VALUE');
  if (budget && total > budget) reasons.push('OVER_BUDGET');
  return reasons;
}
function explain(reasons: Reason[], total: number, budget: number | null): string {
  const parts = [];
  if (reasons.includes('HIGH_VALUE')) parts.push(`above the ₹${config.highValueLimit} safety limit`);
  if (reasons.includes('OVER_BUDGET')) parts.push(`above the user's usual budget of ₹${budget}`);
  return `₹${total} is ${parts.join(' and ')}`;
}

/** Runs every rule again on the cart as it is now. Used by preview and again inside place_order. */
async function assertOrderable(sql: Sql, user: User): Promise<CartView> {
  const cart = await viewCart(sql, user);
  if (!cart.restaurant || !cart.items.length) throw new AppError('CART_EMPTY', 'The cart is empty. Add a dish first.', 409);
  assertCanOrderFrom(await getRestaurant(sql, cart.restaurant.id), user);
  const bad = cart.items.filter((i) => i.problems.length);
  if (bad.length) {
    throw new AppError('DISH_NOT_ALLOWED', `Remove these first. ${bad.flatMap((i) => i.problems).join('. ')}.`, 422, { dish_ids: bad.map((i) => i.dish_id) });
  }
  return cart;
}

async function issue(sql: Sql, user: User, cart: CartView, version: number, stage: 1 | 2, reasons: Reason[]) {
  const id = `cnf_${randomBytes(18).toString('base64url')}`;
  const expires_at = new Date(Date.now() + config.confirmationTtlMs).toISOString();
  // A newer permit replaces older unused ones.
  await sql.query('DELETE FROM confirmations WHERE user_id=$1 AND used_at IS NULL', [user.id]);
  await sql.query(
    'INSERT INTO confirmations (id_hash,user_id,cart_version,fingerprint,total,stage,reasons,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [sha256(id), user.id, version, fingerprint(cart, user), cart.total, stage, reasons, expires_at],
  );
  return { confirmation_id: id, expires_at };
}

export async function previewOrder(db: Db, userId: string, opts: { max_total?: number } = {}) {
  return db.tx(async (sql) => {
    const { version } = await lockCart(sql, userId);
    const user = await getUser(sql, userId);
    const cart = await assertOrderable(sql, user);
    if (opts.max_total != null && cart.total > opts.max_total) {
      throw new AppError(
        'OVER_MAX_TOTAL',
        `The cart is ₹${cart.total}, which is ₹${cart.total - opts.max_total} over the ₹${opts.max_total} the user asked for. No confirmation was issued.`,
        422,
        { total: cart.total, max_total: opts.max_total },
      );
    }
    const reasons = secondLookReasons(cart.total, user.profile.budget);
    const permit = await issue(sql, user, cart, version, 1, reasons);
    return {
      ...permit,
      ...cart,
      delivery_address: `${user.profile.address_line}`,
      requires_second_confirmation: reasons.length > 0,
      second_confirmation_reasons: reasons,
      next_step:
        'Show this preview to the user and wait for an explicit yes before calling place_order.' +
        (reasons.length ? ` ${explain(reasons, cart.total, user.profile.budget)}, so place_order will ask for a second yes.` : ''),
    };
  });
}

export async function placeOrder(db: Db, userId: string, confirmationId: string) {
  const result = await db.tx(async (sql) => {
    const { version } = await lockCart(sql, userId);
    const [permit] = await sql.query('SELECT * FROM confirmations WHERE id_hash=$1 AND user_id=$2', [sha256(confirmationId.trim()), userId]);
    if (!permit) throw new AppError('CONFIRMATION_INVALID', 'This confirmation id is not valid. Call preview_order and show the user the preview.', 403);
    if (permit.used_at) {
      throw new AppError('CONFIRMATION_USED', 'This confirmation id was already used.', 409, permit.order_id ? { order_id: permit.order_id } : undefined);
    }
    if (new Date(permit.expires_at) <= new Date()) throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation id has expired. Call preview_order again.', 410);

    const user = await getUser(sql, userId);
    const cart = await assertOrderable(sql, user);
    if (permit.cart_version !== version || permit.fingerprint !== fingerprint(cart, user)) {
      throw new AppError('CONFIRMATION_STALE', 'The cart or address changed after the preview. Call preview_order again.', 409);
    }

    const reasons = secondLookReasons(cart.total, user.profile.budget);
    if (reasons.length && permit.stage === 1) {
      await sql.query('UPDATE confirmations SET used_at=now() WHERE id_hash=$1', [permit.id_hash]);
      const next = await issue(sql, user, cart, version, 2, reasons);
      return {
        placed: false as const,
        status: 'NEEDS_SECOND_CONFIRMATION' as const,
        ...next,
        total: cart.total,
        reasons,
        message: `Not placed yet. ${explain(reasons, cart.total, user.profile.budget)}. Ask the user again, and only after a second yes call place_order with this new confirmation id.`,
      };
    }

    const orderId = randomUUID();
    const now = new Date().toISOString();
    await sql.query(
      `INSERT INTO orders (id,user_id,restaurant_id,status,total,prep_minutes,travel_minutes,address_line,placed_at)
       VALUES ($1,$2,$3,'PLACED',$4,$5,$6,$7,$8)`,
      [orderId, userId, cart.restaurant!.id, cart.total, cart.prep_minutes, cart.travel_minutes, user.profile.address_line, now],
    );
    for (const i of cart.items) {
      await sql.query('INSERT INTO order_items (order_id,dish_id,name,unit_price,quantity) VALUES ($1,$2,$3,$4,$5)', [orderId, i.dish_id, i.name, i.unit_price, i.quantity]);
    }
    await sql.query("INSERT INTO order_events (order_id,status,at) VALUES ($1,'PLACED',$2)", [orderId, now]);
    await sql.query('UPDATE confirmations SET used_at=now(),order_id=$2 WHERE id_hash=$1', [permit.id_hash, orderId]);
    await emptyCart(sql, userId);
    await sql.query('DELETE FROM group_links WHERE user_id=$1', [userId]); // the group order is done
    return { placed: true as const, orderId };
  });

  if (!result.placed) return result;
  const order = await getOrder(db, userId, result.orderId);
  return {
    placed: true as const, status: 'PLACED' as const, order_id: order.order_id, total: order.total,
    eta_minutes: order.eta_minutes, order, message: `Order placed with ${order.restaurant.name}.`,
  };
}
