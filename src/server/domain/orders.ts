import { EventEmitter } from 'node:events';
import type { Db } from '../db.ts';
import { config } from '../config.ts';
import { AppError } from './errors.ts';

export const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;
export type OrderStatus = (typeof LIFECYCLE)[number] | 'CANCELLED';
const CANCELLABLE: OrderStatus[] = ['PLACED', 'ACCEPTED'];

/** Seconds after placement at which each stage starts. Cooking and riding scale with the real ETA. */
export function schedule(prepMinutes: number, travelMinutes: number, perMinute = config.simSecondsPerMinute): Record<(typeof LIFECYCLE)[number], number> {
  const accepted = 5 * perMinute;
  const preparing = 15 * perMinute;
  const out = preparing + prepMinutes * perMinute;
  return { PLACED: 0, ACCEPTED: accepted, PREPARING: preparing, OUT_FOR_DELIVERY: out, DELIVERED: out + travelMinutes * perMinute };
}

/** Fires `order:<id>` whenever a status changes. */
export const orderBus = new EventEmitter().setMaxListeners(0);

/**
 * Status is a pure function of time since placement, saved as it is reached. Nothing depends on a timer
 * having run, so a restart or a sleeping free-tier host catches up on the next read.
 */
async function catchUp(db: Db, where: string, params: unknown[]): Promise<void> {
  const rows = await db.query(
    `SELECT id,status,prep_minutes,travel_minutes,placed_at FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED') AND ${where}`,
    params,
  );
  for (const o of rows) {
    const placed = new Date(o.placed_at).getTime();
    const elapsed = (Date.now() - placed) / 1000;
    const plan = schedule(o.prep_minutes, o.travel_minutes);
    let current = o.status as OrderStatus;
    for (const next of LIFECYCLE.slice(LIFECYCLE.indexOf(o.status) + 1)) {
      if (elapsed < plan[next]) break;
      const at = new Date(placed + plan[next] * 1000).toISOString();
      // The old status in WHERE makes this safe against a cancel or a second server doing the same step.
      const moved = await db.tx(async (sql) => {
        const hit = await sql.query('UPDATE orders SET status=$2 WHERE id=$1 AND status=$3 RETURNING id', [o.id, next, current]);
        if (hit.length) await sql.query('INSERT INTO order_events (order_id,status,at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [o.id, next, at]);
        return hit.length > 0;
      });
      if (!moved) break;
      current = next;
      orderBus.emit(`order:${o.id}`);
    }
  }
}

export function startSimulator(db: Db): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    await catchUp(db, 'TRUE', []).catch((e) => console.error('simulator', e.message));
    busy = false;
  }, 1000);
  return () => clearInterval(timer);
}

const UUID = /^[0-9a-f-]{36}$/i;
export async function getOrder(db: Db, userId: string, orderId?: string) {
  if (orderId && !UUID.test(orderId)) throw new AppError('ORDER_NOT_FOUND', 'You have no order with that id.', 404);
  if (orderId) await catchUp(db, 'id=$1 AND user_id=$2', [orderId, userId]);
  else await catchUp(db, 'user_id=$1', [userId]);
  const [o] = await db.query(
    `SELECT o.*, r.name AS restaurant_name FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND ($2::uuid IS NULL OR o.id=$2) ORDER BY o.placed_at DESC LIMIT 1`,
    [userId, orderId ?? null],
  );
  if (!o) throw new AppError('ORDER_NOT_FOUND', orderId ? 'You have no order with that id.' : 'You have not placed an order yet.', 404);
  const items = await db.query('SELECT dish_id,name,unit_price,quantity FROM order_items WHERE order_id=$1 ORDER BY dish_id', [o.id]);
  const events = await db.query('SELECT status,at FROM order_events WHERE order_id=$1 ORDER BY at', [o.id]);
  const elapsed = (Date.now() - new Date(o.placed_at).getTime()) / 1000;
  const total = schedule(o.prep_minutes, o.travel_minutes).DELIVERED;
  const quoted = o.prep_minutes + o.travel_minutes;
  const live = o.status !== 'DELIVERED' && o.status !== 'CANCELLED';
  return {
    order_id: o.id as string,
    status: o.status as OrderStatus,
    restaurant: { id: o.restaurant_id as string, name: o.restaurant_name as string },
    items: items as { dish_id: string; name: string; unit_price: number; quantity: number }[],
    total: o.total as number,
    delivery_address: o.address_line as string,
    placed_at: new Date(o.placed_at).toISOString(),
    /** Minutes left in simulated time, scaled so it starts at the quoted ETA. */
    eta_minutes: live ? Math.max(1, Math.ceil(quoted * (1 - elapsed / total))) : 0,
    can_cancel: CANCELLABLE.includes(o.status),
    timeline: events.map((e) => ({ status: e.status as OrderStatus, at: new Date(e.at).toISOString() })),
  };
}
export type OrderView = Awaited<ReturnType<typeof getOrder>>;

export async function cancelOrder(db: Db, userId: string, orderId?: string) {
  const order = await getOrder(db, userId, orderId);
  const hit = await db.tx(async (sql) => {
    const rows = await sql.query("UPDATE orders SET status='CANCELLED' WHERE id=$1 AND user_id=$2 AND status = ANY($3) RETURNING id", [order.order_id, userId, CANCELLABLE]);
    if (rows.length) await sql.query("INSERT INTO order_events (order_id,status,at) VALUES ($1,'CANCELLED',$2)", [order.order_id, new Date().toISOString()]);
    return rows.length > 0;
  });
  const now = await getOrder(db, userId, order.order_id);
  if (!hit) {
    const why = now.status === 'CANCELLED' ? 'This order is already cancelled.' : `Too late to cancel. The order is ${now.status.toLowerCase().replace(/_/g, ' ')}.`;
    throw new AppError('CANNOT_CANCEL', why, 409, { status: now.status });
  }
  orderBus.emit(`order:${order.order_id}`);
  return now;
}

export async function listOrders(db: Db, userId: string, limit = 10) {
  await catchUp(db, 'user_id=$1', [userId]);
  const rows = await db.query('SELECT id FROM orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT $2', [userId, limit]);
  return Promise.all(rows.map((r) => getOrder(db, userId, r.id)));
}

/** What this user orders most, for "my usual". Cancelled orders do not count. */
export const usualDishes = (db: Db, userId: string) =>
  db.query<{ dish_id: string; name: string; restaurant: string; times: number; quantity: number }>(
    `SELECT i.dish_id, i.name, r.name AS restaurant, count(*)::int AS times, round(avg(i.quantity))::int AS quantity
     FROM order_items i JOIN orders o ON o.id=i.order_id JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND o.status<>'CANCELLED'
     GROUP BY i.dish_id,i.name,r.name ORDER BY times DESC, max(o.placed_at) DESC LIMIT 5`,
    [userId],
  );
