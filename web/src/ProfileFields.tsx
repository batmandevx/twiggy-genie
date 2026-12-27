import type { User } from './api.ts';

export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = [['veg', 'Veg'], ['jain', 'Jain'], ['eggetarian', 'Veg + egg'], ['nonveg', 'Non-veg']] as const;
const ALLERGENS = [['peanut', 'Peanut'], ['tree_nut', 'Tree nuts'], ['dairy', 'Dairy'], ['gluten', 'Gluten'], ['soy', 'Soy'], ['egg', 'Egg'], ['shellfish', 'Shellfish']] as const;

export interface ProfileDraft { diet: string; allergens: string[]; budget: string; city: string; address_line: string }
export const draftOf = (u?: User): ProfileDraft => ({
  diet: u?.profile.diet ?? 'veg', allergens: u?.profile.allergens ?? [], budget: u?.profile.budget ? String(u.profile.budget) : '',
  city: u?.profile.city ?? 'Bengaluru', address_line: u?.profile.address_line ?? '',
});
export const toBody = (d: ProfileDraft) => ({ ...d, budget: d.budget ? Number(d.budget) : null, address_line: d.address_line || undefined });

export function ProfileFields({ value: v, onChange }: { value: ProfileDraft; onChange: (v: ProfileDraft) => void }) {
  const set = (patch: Partial<ProfileDraft>) => onChange({ ...v, ...patch });
  const others = v.allergens.filter((a) => !ALLERGENS.some(([k]) => k === a));
  return (
    <>
      <fieldset>
        <legend>What do you eat?</legend>
        <div className="chips">
          {DIETS.map(([k, label]) => (
            <label key={k} className="chip"><input type="radio" name="diet" checked={v.diet === k} onChange={() => set({ diet: k })} /><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies</legend>
        <p className="hint">Dishes with these can never enter your cart.</p>
        <div className="chips">
          {[...ALLERGENS, ...others.map((o) => [o, o] as const)].map(([k, label]) => (
            <label key={k} className="chip chip-warn">
              <input type="checkbox" checked={v.allergens.includes(k)} onChange={(e) => set({ allergens: e.target.checked ? [...v.allergens, k] : v.allergens.filter((a) => a !== k) })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="pair">
        <label className="field">City<select value={v.city} onChange={(e) => set({ city: e.target.value, address_line: '' })}>{CITIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field">Usual budget (₹)<input inputMode="numeric" name="budget" autoComplete="off" value={v.budget} placeholder="No limit" onChange={(e) => set({ budget: e.target.value.replace(/\D/g, '').slice(0, 5) })} /></label>
      </div>
      <label className="field">Delivery address<input value={v.address_line} placeholder="Flat, street, area" name="address" autoComplete="street-address" maxLength={200} onChange={(e) => set({ address_line: e.target.value })} /></label>
    </>
  );
}
