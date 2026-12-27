import { flushSync } from 'react-dom';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, rupees, type CartView, type Menu, type Place } from './api.ts';
import { DishArt, dishKind } from './DishArt.tsx';
import { VegMark } from './Ticket.tsx';

type Dish = Menu['dishes'][number];
const base = (name: string) => name.replace(/ \(.*/, '');
const labels = (a: string[]) => a.join(', ').replace(/_/g, ' ');
/** Which restaurant is open lives in the address, so the phone's back button closes the menu instead of leaving Twiggy. */
const placeInUrl = () => location.hash.match(/^#menu\/(R\d+)$/)?.[1] ?? null;

/** One of each kind of dish first, then the second of each, so the row does not open with five curries. */
const varied = (names: string[]) => {
  const seen: Record<string, number> = {};
  return names.map((name) => ({ name, turn: (seen[dishKind(name)] = (seen[dishKind(name)] ?? 0) + 1) })).sort((a, b) => a.turn - b.turn).map((x) => x.name);
};
/** Each place shows one of its own dishes. The id picks which, so two dosa places do not look the same. */
const face = (p: Place) => varied(p.dishes.map((d) => d.name))[Number(p.id.slice(1)) % Math.min(p.dishes.length, 5)]!;
const STILL = matchMedia('(prefers-reduced-motion: reduce)');
/** The dish hops from the menu into the cart, so it is clear where it went. */
function fly(from: Element) {
  const to = document.querySelector('.ticket-head h2');
  if (STILL.matches || !to) return;
  const [a, b] = [from.getBoundingClientRect(), to.getBoundingClientRect()];
  const ghost = from.cloneNode(true) as HTMLElement;
  ghost.classList.add('flying');
  Object.assign(ghost.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.append(ghost);
  const [x, y] = [b.left + b.width / 2 - a.left - a.width / 2, b.top + b.height / 2 - a.top - a.height / 2];
  ghost.animate([{ transform: 'none' }, { transform: `translate(${x * 0.5}px, ${Math.min(0, y) * 0.6 - 90}px) scale(0.75) rotate(20deg)`, offset: 0.45 }, { transform: `translate(${x}px, ${y}px) scale(0.2) rotate(50deg)`, opacity: 0.4 }], { duration: 620, easing: 'cubic-bezier(0.45, 0, 0.4, 1)' }).finished.finally(() => ghost.remove());
}
const Star = ({ value }: { value: number }) => <span className="star" aria-label={`Rated ${value} out of 5`}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8l2.5 5.2 5.7.8-4.1 4 1 5.7L10 14.8l-5.1 2.7 1-5.7-4.1-4 5.7-.8Z" /></svg>{value.toFixed(1)}</span>;

const FILTERS: [string, (p: Place) => boolean][] = [
  ['Under 30 min', (p) => p.eta_minutes <= 30], ['Rated 4 and up', (p) => p.rating >= 4], ['Easy on the wallet', (p) => p.price_band === 1], ['Open now', (p) => p.is_open],
];
const SORTS: Record<string, (a: Place, b: Place) => number> = { 'Best rated': (a, b) => b.rating - a.rating, 'Fastest': (a, b) => a.eta_minutes - b.eta_minutes, 'Nearest': (a, b) => a.distance_km - b.distance_km };

interface Props { cart: CartView | null; busy: boolean; onCart: (c: CartView) => void; onSay: (text: string) => void; children: ReactNode }

export function Browse({ children, ...props }: Props) {
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [city, setCity] = useState('');
  const [error, setError] = useState('');
  const [dish, setDish] = useState('');
  const [on, setOn] = useState<string[]>([]);
  const [sort, setSort] = useState('Best rated');
  const [open, setOpen] = useState(placeInUrl);
  const scroller = useRef<HTMLDivElement>(null);
  const left = useRef(0);
  const visited = useRef('');

  const load = () => { setError(''); api('/browse').then((r) => { setPlaces(r.places); setCity(r.city); }).catch((e) => setError(e.message)); };
  useEffect(() => {
    load();
    const follow = () => {
      const next = placeInUrl();
      if (next) visited.current = next;
      // The photo on the card grows into the photo on the menu, and back.
      if (document.startViewTransition && !STILL.matches) document.startViewTransition(() => flushSync(() => setOpen(next)));
      else setOpen(next);
    };
    addEventListener('hashchange', follow);
    return () => removeEventListener('hashchange', follow);
  }, []);
  // Coming back from a menu returns to the same spot in the list.
  useEffect(() => { scroller.current?.scrollTo({ top: open ? 0 : left.current }); }, [open]);

  // The dishes most places nearby serve, so a tap always has a real choice behind it.
  const cravings = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of places ?? []) if (p.is_open) for (const d of p.dishes) n.set(d.name, (n.get(d.name) ?? 0) + 1);
    return varied([...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name));
  }, [places]);
  const shown = (places ?? []).filter((p) => (!dish || p.dishes.some((d) => d.name === dish)) && FILTERS.every(([name, test]) => !on.includes(name) || test(p)))
    .sort((a, b) => Number(b.is_open) - Number(a.is_open) || SORTS[sort]!(a, b));

  const place = open && places?.find((p) => p.id === open);
  if (place) return <div className="browse" ref={scroller}><PlaceMenu key={place.id} place={place} face={dish && place.dishes.some((d) => d.name === dish) ? dish : face(place)} first={dish} {...props} /></div>;
  return (
    <div className="browse" ref={scroller}>
      {children}
      {error && <p className="error" role="alert">{error} <button className="link" onClick={load}>Try again</button></p>}
      {cravings.length > 0 && (
        <section>
          <h2>Pick a dish</h2>
          <ul className="cravings">
            {cravings.map((name) => <li key={name}><button aria-pressed={dish === name} onClick={() => setDish(dish === name ? '' : name)}><DishArt name={name} size={92} /><span>{name}</span></button></li>)}
          </ul>
        </section>
      )}
      {places && (
        <section>
          <h2 aria-live="polite">{shown.length} {shown.length === 1 ? 'place' : 'places'} {dish ? `for ${dish.toLowerCase()}` : 'that deliver to you'} in {city}</h2>
          <div className="filters">
            {dish && <button aria-pressed="true" onClick={() => setDish('')}>{dish}<b aria-hidden="true">×</b><span className="sr">, tap to clear</span></button>}
            {FILTERS.map(([name]) => <button key={name} aria-pressed={on.includes(name)} onClick={() => setOn((xs) => (xs.includes(name) ? xs.filter((x) => x !== name) : [...xs, name]))}>{name}</button>)}
            <label>Sort by <select value={sort} onChange={(e) => setSort(e.target.value)}>{Object.keys(SORTS).map((s) => <option key={s}>{s}</option>)}</select></label>
          </div>
          {shown.length === 0 && <p>No place matches all of those. <button className="link" onClick={() => { setOn([]); setDish(''); }}>Clear filters</button></p>}
          <ul className="places">
            {shown.map((p) => {
              const hit = p.dishes.find((d) => d.name === dish);
              return (
                <li key={p.id} className={p.is_open ? '' : 'shut'}>
                  <a href={`#menu/${p.id}`} onClick={(e) => {
                    left.current = scroller.current?.scrollTop ?? 0;
                    for (const x of scroller.current!.querySelectorAll<HTMLElement>('.dish-banner')) x.style.viewTransitionName = '';
                    e.currentTarget.querySelector<HTMLElement>('.dish-banner')!.style.viewTransitionName = 'place';
                  }}>
                    <span className="cover" ref={(el) => { if (el && visited.current === p.id) (el.firstElementChild as HTMLElement).style.viewTransitionName = 'place'; }}><DishArt name={hit?.name ?? face(p)} size={500} shape="banner" /></span>
                    <b>{p.name}</b>
                    <span className="facts"><Star value={p.rating} />{p.is_open ? `${p.eta_minutes} min` : 'Closed right now'}</span>
                    <small>{hit ? `${hit.name} from ${rupees(hit.from)}` : `${p.cuisine}, from ${rupees(Math.min(...p.dishes.map((d) => d.from)))}`}</small>
                    <small>{p.suits === p.total ? 'The whole menu suits you' : `${p.suits} of ${p.total} dishes suit you`}</small>
                  </a>
                </li>
              );
            })}
          </ul>
          <p className="fine">Photos show a typical version of each dish. <a href="/photos">Photo credits</a></p>
        </section>
      )}
    </div>
  );
}

function PlaceMenu({ place, face, first, cart, busy, onCart, onSay }: { place: Place; face: string; first: string } & Omit<Props, 'children'>) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [find, setFind] = useState('');
  const [note, setNote] = useState('');
  const [clash, setClash] = useState<{ dish: Dish; from: string } | null>(null);
  const [saving, setSaving] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); api(`/restaurants/${place.id}/menu`).then(setMenu).catch((e) => setNote(e.message)); }, [place.id]);

  const set = async (d: Dish, quantity: number, replace_cart?: boolean, tapped?: Element | null) => {
    setSaving(d.id); setNote(''); setClash(null);
    try { onCart(await api('/cart/items', 'POST', { dish_id: d.id, quantity, mode: 'set', replace_cart })); if (tapped) fly(tapped); }
    catch (e: any) { if (e.code === 'CART_RESTAURANT_CONFLICT') setClash({ dish: d, from: e.details.cart_restaurant }); else setNote(e.message); }
    setSaving('');
  };
  const count = (id: string) => cart?.items.find((i) => i.dish_id === id)?.quantity ?? 0;
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const mine = (menu?.dishes ?? []).filter((d) => d.allowed_for_user && words.every((w) => d.name.toLowerCase().includes(w)));
  const groups = [...Map.groupBy(mine, (d) => base(d.name))].sort(([a], [b]) => Number(b === first) - Number(a === first));
  const out = [...new Map((menu?.dishes ?? []).filter((d) => !d.allowed_for_user).map((d) => [base(d.name), d])).values()];

  return (
    <>
      <a className="back" href="#" onClick={(e) => { e.preventDefault(); history.length > 1 ? history.back() : (location.hash = ''); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>All restaurants
      </a>
      <div className="cover cover-menu"><DishArt name={face} size={960} shape="banner" /></div>
      <header className="place">
        <div>
          <h1 ref={heading} tabIndex={-1}>{place.name}</h1>
          <p>{place.cuisine}, {place.distance_km} km away. Open {place.open_hours.replace('-', ' to ')}.</p>
          <p className="facts"><Star value={place.rating} />{place.is_open ? `about ${place.eta_minutes} min to you` : 'Closed right now'}</p>
        </div>
        {place.is_open && <button className="btn btn-main" disabled={busy} onClick={() => onSay(`Something good from ${place.name}`)}>Let Genie pick for me</button>}
      </header>
      <label className="find"><span className="sr">Search this menu</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Search ${place.name}`} name="menu-search" autoComplete="off" /></label>
      <p className="note" role="status">{note}</p>
      {menu && !groups.length && <p>Nothing here matches “{find}”. <button className="link" onClick={() => setFind('')}>Show the whole menu</button></p>}
      {groups.map(([name, dishes]) => (
        <section key={name} className="course">
          <h2>{name}</h2>
          <ul>
            {dishes.sort((a, b) => a.price - b.price).map((d) => (
              <li key={d.id}>
                <div className="course-text">
                  <p><VegMark type={d.veg_type as 'veg' | 'egg' | 'nonveg'} /> <b>{d.name}</b></p>
                  <p className="facts"><b>{rupees(d.price)}</b><Star value={d.rating} />{d.eta_minutes} min</p>
                  <small>{d.allergens.length ? `Contains ${labels(d.allergens)}` : 'No listed allergens'}, spice {d.spice_level}/5{d.jain_friendly ? ', Jain friendly' : ''}</small>
                </div>
                <div className="course-side">
                  <DishArt name={d.name} size={124} shape="tile" />
                  {!place.is_open ? null : count(d.id) ? (
                    <div className="stepper stepper-on">
                      <button aria-label={`One less ${d.name}`} disabled={busy || !!saving} onClick={() => set(d, count(d.id) - 1)}>−</button>
                      <b aria-live="polite">{count(d.id)}</b>
                      <button aria-label={`One more ${d.name}`} disabled={busy || !!saving} onClick={() => set(d, count(d.id) + 1)}>+</button>
                    </div>
                  ) : <button className="add" aria-label={`Add ${d.name}`} disabled={busy || !!saving} onClick={(e) => set(d, 1, undefined, e.currentTarget.parentElement!.querySelector('.dish-art'))}>Add</button>}
                </div>
                {clash?.dish.id === d.id && (
                  <div className="clash" role="alert">
                    <p>Your cart has food from {clash.from}. One order comes from one restaurant.</p>
                    <button className="btn btn-yes" onClick={() => set(d, 1, true)}>Empty it and add this</button>
                    <button className="btn" onClick={() => setClash(null)}>Keep my cart</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {out.length > 0 && !find && (
        <details className="left-out">
          <summary>{out.length} {out.length === 1 ? 'dish' : 'dishes'} left out for you</summary>
          <ul>{out.map((d) => <li key={d.id}><b>{base(d.name)}</b> {[d.allergens.length ? `Contains ${labels(d.allergens)}` : '', d.veg_type !== 'veg' ? { egg: 'has egg', nonveg: 'has meat or fish' }[d.veg_type as 'egg'] : ''].filter(Boolean).join(', ') || d.blocked_reasons[0]}</li>)}</ul>
        </details>
      )}
    </>
  );
}
