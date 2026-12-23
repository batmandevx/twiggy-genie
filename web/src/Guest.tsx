import { useCallback, useEffect, useState } from 'react';
import { api, rupees } from './api.ts';
import { VegMark } from './Ticket.tsx';

type Mark = 'veg' | 'egg' | 'nonveg';
interface View {
  host: string; restaurant: { name: string; cuisine: string } | null; total: number;
  items: { dish_id: string; name: string; veg_type: Mark; quantity: number; unit_price: number; added_by: string[] }[];
  dishes: { id: string; name: string; veg_type: Mark; spice_level: number; allergens: string[]; price: number }[];
}
const savedName = () => { try { return localStorage.getItem('twiggy-guest') ?? ''; } catch { return ''; } };

/** What a friend sees after opening a group order link. No account needed. */
export function Guest({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [name, setName] = useState(savedName);
  const [note, setNote] = useState('');
  const [closed, setClosed] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api(`/group/${token}`).then(setView).catch((e) => setClosed(e.message)), [token]);
  useEffect(() => {
    void load();
    const t = setInterval(() => { if (!document.hidden) void load(); }, 6000);
    return () => clearInterval(t);
  }, [load]);

  const add = async (id: string, dish: string) => {
    if (!name.trim()) { setNote('Type your name first, so they know who added it.'); document.getElementById('guest-name')?.focus(); return; }
    setBusy(true);
    try {
      setView(await api(`/group/${token}/items`, 'POST', { name: name.trim(), dish_id: id, quantity: 1 }));
      setNote(`Added ${dish}.`);
      try { localStorage.setItem('twiggy-guest', name.trim()); } catch { /* private window */ }
    } catch (e: any) { setNote(e.message); }
    setBusy(false);
  };

  if (closed) return <main className="page"><p className="logo">twiggy</p><h1>This order is closed</h1><p>{closed}</p></main>;
  if (!view) return null;
  return (
    <main className="page">
      <p className="logo">twiggy</p>
      <h1>Add your food to {view.host}'s order</h1>
      {view.restaurant
        ? <p>{view.restaurant.name}, {view.restaurant.cuisine}. {view.host} checks everything and places the order. This is the part of the menu that suits the whole order.</p>
        : <p>{view.host}'s cart is empty right now. This page updates by itself.</p>}
      <label className="field">Your name<input id="guest-name" value={name} maxLength={24} autoComplete="given-name" onChange={(e) => setName(e.target.value)} /></label>
      <p className="note" role="status">{note}</p>
      {view.items.length > 0 && (
        <section>
          <h2>In the cart, {rupees(view.total)}</h2>
          <ul className="menu">{view.items.map((i) => <li key={i.dish_id}><VegMark type={i.veg_type} /><div className="line-name">{i.quantity} × {i.name}{i.added_by.length > 0 && <small>Added by {i.added_by.join(', ')}</small>}</div><b className="amount">{rupees(i.unit_price * i.quantity)}</b></li>)}</ul>
        </section>
      )}
      {view.dishes.length > 0 && (
        <section>
          <h2>Menu</h2>
          <ul className="menu">
            {view.dishes.map((d) => (
              <li key={d.id}>
                <VegMark type={d.veg_type} />
                <div className="line-name">{d.name}<small>{d.allergens.length ? `Contains ${d.allergens.join(', ').replace(/_/g, ' ')}` : 'No listed allergens'}, spice {d.spice_level}/5</small></div>
                <b className="amount">{rupees(d.price)}</b>
                <button className="btn" disabled={busy} aria-label={`Add ${d.name}`} onClick={() => add(d.id, d.name)}>Add</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
