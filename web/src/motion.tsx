import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { rupees } from './api.ts';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A heading whose words rise into place. Screen readers get it as one sentence. */
export function Rise({ text }: { text: string }) {
  return <h1 aria-label={text}>{text.split(' ').map((w, i) => <span key={i} className="rise" aria-hidden="true"><span style={{ animationDelay: `${i * 0.045}s` }}>{w}</span>{' '}</span>)}</h1>;
}

/** Rupees that count to a new value, so a change in the total is noticed. */
export function Money({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (start === value || still()) return setShown(value);
    let frame = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 350);
      setShown(Math.round(start + (value - start) * (1 - (1 - k) ** 3)));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); setShown(value); };
  }, [value]);
  return <><span aria-hidden="true">{rupees(shown)}</span><span className="sr">{rupees(value)}</span></>;
}

/** Lets plates lean towards the pointer by a few pixels. Mouse only. Moves each plate itself: a variable on the parent would restyle everything inside. */
const DEPTH = [26, 12, 20, 9, 30];
export function lean(e: PointerEvent<HTMLElement>) {
  if (e.pointerType !== 'mouse' || still()) return;
  const r = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
  e.currentTarget.querySelectorAll<HTMLElement>('.served').forEach((plate, i) => { plate.style.transform = `translate(${x * DEPTH[i]!}px, ${y * DEPTH[i]!}px)`; });
}

/** Curry leaves and turmeric, thrown once when an order is placed. */
const BITS = Array.from({ length: 22 }, (_, i) => ({
  '--x': `${Math.round(Math.cos(i * 2.4) * (60 + (i % 5) * 32))}px`, '--y': `${Math.round(120 + ((i * 53) % 240))}px`, '--r': `${(i * 97) % 540}deg`, animationDelay: `${(i % 6) * 0.03}s`,
}) as CSSProperties);
export const Scatter = () => <div className="scatter" aria-hidden="true">{BITS.map((style, i) => <i key={i} style={style} />)}</div>;
