import { rupees, type DishOption } from './api.ts';
import { DishArt } from './DishArt.tsx';
import { VegMark } from './Ticket.tsx';

/** Other dishes from the same search. All of them already fit the user's diet and allergies. */
export function Options({ options, onPick }: { options: DishOption[]; onPick: (o: DishOption) => void }) {
  return (
    <section className="options" aria-label="Other safe choices">
      <p>Also safe for you</p>
      <ul>
        {options.map((o) => (
          <li key={o.id}>
            <button onClick={() => onPick(o)}>
              <span className="option-top"><DishArt name={o.name} /><b>{rupees(o.price)}</b></span>
              <span className="option-name"><VegMark type={o.veg_type} />{o.name}</span>
              <small>{o.restaurant}</small>
              <small>{o.eta_minutes} min, rated {o.rating.toFixed(1)}{o.spice_level > 2 ? `, spice ${o.spice_level}/5` : ''}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
