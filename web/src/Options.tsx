import { rupees, type DishOption } from './api.ts';
import { DishArt } from './DishArt.tsx';
import { VegMark } from './Ticket.tsx';

/** A short menu of other dishes from the same search. All of them already fit the user's diet and allergies. */
export function Options({ options, onPick }: { options: DishOption[]; onPick: (o: DishOption) => void }) {
  return (
    <section className="menu-card" aria-label="Other safe choices">
      <h2>Also safe for you</h2>
      <ul>
        {options.map((o) => (
          <li key={o.id}>
            <button onClick={() => onPick(o)}>
              <DishArt name={o.name} size={52} />
              <span className="menu-dish">
                <span className="menu-line"><b>{o.name}</b><VegMark type={o.veg_type} /><i aria-hidden="true" /><b>{rupees(o.price)}</b></span>
                <small>{o.restaurant}, {o.eta_minutes} min, rated {o.rating.toFixed(1)}{o.spice_level > 2 ? `, spice ${o.spice_level}/5` : ''}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
