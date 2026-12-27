import { useEffect, useState, type CSSProperties } from 'react';
import { DishArt } from './DishArt.tsx';
import { Leaf } from './Leaf.tsx';
import { Money, Scatter } from './motion.tsx';
import { rupees, type CartView, type OrderView, type PreviewView } from './api.ts';

export function VegMark({ type }: { type: 'veg' | 'egg' | 'nonveg' }) {
  return <span className={`mark mark-${type}`} role="img" aria-label={{ veg: 'Veg', egg: 'Contains egg', nonveg: 'Non-veg' }[type]} />;
}

const STAGES = [['PLACED', 'Order placed'], ['ACCEPTED', 'Restaurant accepted'], ['PREPARING', 'Being cooked'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']] as const;
export const stageLabel = (s: string) => STAGES.find(([k]) => k === s)?.[1] ?? 'Cancelled';

function Tracker({ order, busy, onCancel, onAgain }: { order: OrderView; busy: boolean; onCancel: () => void; onAgain?: () => void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => { if (!sure) return; const t = setTimeout(() => setSure(false), 5000); return () => clearTimeout(t); }, [sure]);
  const at = STAGES.findIndex(([k]) => k === order.status);
  if (order.status === 'CANCELLED') return <section className="tracker"><h2>Order cancelled</h2><p>{order.restaurant.name}, {rupees(order.total)}</p></section>;
  const dishes = order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
  if (order.status === 'DELIVERED') {
    return (
      <section className="tracker arrived" aria-live="polite">
        <h2>It’s here. Enjoy!</h2>
        <p>{dishes} from {order.restaurant.name}, {rupees(order.total)}</p>
        {onAgain && <button className="btn btn-yes" disabled={busy} onClick={onAgain}>Order this again</button>}
      </section>
    );
  }
  return (
    <section className="tracker" aria-live="polite">
      {order.status === 'PLACED' && <Scatter key={order.order_id} />}
      <h2>{order.eta_minutes} min to go</h2>
      <p>{dishes} from {order.restaurant.name}</p>
      <div className="road" style={{ '--at': (at + 0.5) / STAGES.length } as CSSProperties} aria-hidden="true">
        <span><svg viewBox="0 0 40 28"><circle cx="9" cy="22" r="4.5" /><circle cx="31" cy="22" r="4.5" /><path d="M13.5 22h13L30 10h-4M9 17.5C9 13 13 12 17 12.5L19.5 18H26" /><rect x="4" y="3" width="11" height="8" rx="1.5" className="box" /></svg></span>
      </div>
      <ol>{STAGES.map(([k, label], i) => <li key={k} className={i < at ? 'past' : i === at ? 'now' : ''}>{label}</li>)}</ol>
      {order.can_cancel && <button className="link link-light" onClick={() => (sure ? onCancel() : setSure(true))}>{sure ? 'Tap again to cancel' : 'Cancel order'}</button>}
    </section>
  );
}

function GroupLink({ link, onStop }: { link: string; onStop: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => {});
  return (
    <div className="group">
      <label className="field">Friends can add dishes with this link<input readOnly value={link} onFocus={(e) => e.target.select()} /></label>
      <div className="row"><button className="link" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button><button className="link" onClick={onStop}>Stop sharing</button></div>
    </div>
  );
}

interface Props {
  cart: CartView | null; preview: PreviewView | null; second: boolean; order: OrderView | null; busy: boolean;
  addedBy: Record<string, string[]>; groupLink: string | null; onShare: () => void; onUnshare: () => void;
  onQuantity: (dishId: string, quantity: number) => void; onSay: (text: string) => void; onCancel: () => void; onAgain: () => void;
}
export function Ticket({ cart, preview, second, order, busy, addedBy, groupLink, onShare, onUnshare, onQuantity, onSay, onCancel, onAgain }: Props) {
  const [open, setOpen] = useState(false); // small screens only
  const c = preview ?? cart;
  const has = !!c?.items.length;
  const served = has ? c.items : order && order.status !== 'CANCELLED' ? order.items : [];
  return (
    <aside className={`rail ${open ? 'open' : ''}`} aria-label="Cart and order">
      <Leaf />
      {order && <Tracker order={order} busy={busy} onCancel={onCancel} onAgain={has ? undefined : onAgain} />}
      <section key={preview ? 'preview' : 'cart'} className={`ticket ${preview ? 'ticket-live' : ''}`}>
        <button className="ticket-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          <h2>{preview ? 'Check your order' : 'Your cart'}</h2>
          <span>{has ? `${c.item_count} ${c.item_count === 1 ? 'item' : 'items'}, ${rupees(c.total)}` : 'Empty'}</span>
        </button>
        <div className="ticket-body">
          {!has && <p className="empty">Nothing here yet. Ask Genie for a dish, or add one from a menu.</p>}
          {has && (
            <>
              <p className="from">{c.restaurant!.name}</p>
              <ul className="lines">
                {c.items.map((i) => (
                  <li key={i.dish_id}>
                    <DishArt name={i.name} size={44} />
                    <div className="line-name"><VegMark type={i.veg_type} /> {i.name}<small>{i.allergens.length ? `Contains ${i.allergens.join(', ').replace(/_/g, ' ')}` : 'No listed allergens'}, spice {i.spice_level}/5{addedBy[i.dish_id] ? `. Added by ${addedBy[i.dish_id]!.join(', ')}` : ''}</small></div>
                    <div className="stepper">
                      <button aria-label={`One less ${i.name}`} disabled={busy} onClick={() => onQuantity(i.dish_id, i.quantity - 1)}>−</button>
                      <b>{i.quantity}</b>
                      <button aria-label={`One more ${i.name}`} disabled={busy || i.quantity >= 50} onClick={() => onQuantity(i.dish_id, i.quantity + 1)}>+</button>
                    </div>
                    <b className="amount">{rupees(i.line_total)}</b>
                  </li>
                ))}
              </ul>
              <dl>
                <div><dt>Arrives in</dt><dd>about {c.eta_minutes} min</dd></div>
                {preview?.delivery_address && <div><dt>To</dt><dd>{preview.delivery_address}</dd></div>}
                {c.budget.over_by > 0 && <div className="over"><dt>Over your budget by</dt><dd>{rupees(c.budget.over_by)}</dd></div>}
                <div className="total"><dt>Total, delivery included</dt><dd><Money value={c.total} /></dd></div>
              </dl>
              {groupLink ? <GroupLink link={groupLink} onStop={onUnshare} /> : <button className="link" disabled={busy} onClick={onShare}>Order with friends</button>}
              {c.warnings.map((w) => <p key={w} className="error">{w}</p>)}
            </>
          )}
        </div>
        {has && (
          <div className="ticket-actions">
            {preview ? (
              <>
                {second && <p className="second">This one needs a second yes.</p>}
                <button className="btn btn-yes" disabled={busy} onClick={() => onSay('Yes')}>{second ? 'Yes, I am sure' : 'Yes, place the order'}</button>
                <button className="btn" disabled={busy} onClick={() => onSay('No')}>Not yet</button>
              </>
            ) : <button className="btn btn-yes" disabled={busy} onClick={() => onSay('Checkout')}>Review order</button>}
          </div>
        )}
      </section>
      {served.length > 0 && <div className="spread" aria-hidden="true">{served.slice(0, 4).map((i) => <span key={i.name}><DishArt name={i.name} size={100} /></span>)}</div>}
    </aside>
  );
}
