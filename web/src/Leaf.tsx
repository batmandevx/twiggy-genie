import { DishArt } from './DishArt.tsx';

/** Banana leaf line drawing: the midrib draws first, then the veins. Decoration only. */
const VEINS = Array.from({ length: 11 }, (_, i) => {
  const y = 540 - i * 44, w = 118 * Math.sin(((i + 1.2) / 12.4) * Math.PI) + 8;
  return [`M200 ${y}q${-w * 0.5} ${-w * 0.16} ${-w} ${-w * 0.62}`, `M200 ${y}q${w * 0.5} ${-w * 0.16} ${w} ${-w * 0.62}`];
}).flat();
export function Leaf({ dishes = [] }: { dishes?: { key: string; name: string }[] }) {
  return (
    <div className="leaf-art" aria-hidden="true">
    <svg viewBox="0 0 400 640" fill="none">
      <path className="leaf-body" d="M200 580C60 500 20 330 70 190 105 95 160 50 200 20c40 30 95 75 130 170 50 140 10 310-130 390Z" />
      <path pathLength={1} className="leaf-rib" d="M200 636V24" />
      {VEINS.map((d, i) => <path key={d} pathLength={1} className="leaf-vein" style={{ animationDelay: `${0.35 + Math.floor(i / 2) * 0.07}s` }} d={d} />)}
    </svg>
    {dishes.slice(0, 5).map((d, i) => <span key={d.key} className={`served served-${i + 1}`}><DishArt name={d.name} size={150} /></span>)}
    </div>
  );
}
