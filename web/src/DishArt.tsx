import { memo, useState, type CSSProperties, type ReactNode } from 'react';
import { photo } from './photos.ts';

/** Dishes seen from above, drawn in code, for when a photo cannot load. Decoration only: the name beside each one carries the meaning. */
const KINDS: [RegExp, string][] = [
  [/dosa/i, 'dosa'], [/roll|paratha|bhature|dabeli|pav\b/i, 'bread'], [/vada/i, 'vada'], [/idli|upma/i, 'idli'],
  [/jamun|rasmalai|brownie|custard|chikki|dessert|meetha/i, 'sweet'], [/biryani|rice|khichdi|quinoa|bowl|salad|sprout|light/i, 'rice'],
  [/noodle|manchurian|kung pao|chilli/i, 'noodles'], [/puri|chaat/i, 'chaat'],
];
export const dishKind = (name: string) => KINDS.find(([re]) => re.test(name))?.[1] ?? 'curry';

const ART: Record<string, ReactNode> = {
  dosa: <><path d="M12 39C16 20 40 12 53 22 49 38 30 48 12 39Z" fill="#d98a2b" /><path d="M16 37C22 24 38 18 49 23" stroke="#f3bd62" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="44" cy="43" r="6" fill="#fff" /><circle cx="44" cy="43" r="4" fill="#7fae5a" /></>,
  idli: <><circle cx="25" cy="26" r="9" fill="#fffaf0" stroke="#e5d9bd" strokeWidth="1.5" /><circle cx="40" cy="31" r="9" fill="#fffaf0" stroke="#e5d9bd" strokeWidth="1.5" /><circle cx="26" cy="43" r="7.5" fill="#c8571b" /><circle cx="24" cy="41" r="1.6" fill="#f5b700" /><circle cx="28.5" cy="44.5" r="1.4" fill="#5f9a3c" /></>,
  vada: <><g fill="none" stroke="#c07a2c" strokeWidth="7"><circle cx="25" cy="26" r="6.5" /><circle cx="41" cy="30" r="6.5" /></g><g fill="none" stroke="#e0a552" strokeWidth="1.6" strokeLinecap="round"><path d="M18.5 25a7 7 0 0 1 5-6M34.5 29a7 7 0 0 1 5-6" /></g><circle cx="28" cy="45" r="7" fill="#fff" stroke="#e5d9bd" strokeWidth="1.5" /><circle cx="28" cy="45" r="4.8" fill="#dfeccf" /><circle cx="29.5" cy="44" r="1.2" fill="#5f9a3c" /></>,
  sweet: <><circle cx="32" cy="32" r="17" fill="#f0b24a" /><circle cx="26" cy="28" r="7" fill="#7a3413" /><circle cx="39" cy="31" r="7" fill="#8a3f18" /><circle cx="30" cy="41" r="6" fill="#7a3413" /><path d="M24 25q2-2 4-1M37 28q2-2 4-1" stroke="#d98a5a" strokeWidth="1.6" strokeLinecap="round" fill="none" /></>,
  noodles: <><circle cx="32" cy="32" r="17" fill="#c8571b" /><path d="M19 29c5-7 9 6 14 0s8 5 12 0M19 36c5-7 9 6 14 0s8 5 12 0M23 42c4-5 7 4 10 0s6 3 8 0" stroke="#f6d488" strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="38" cy="25" r="2" fill="#5f9a3c" /><circle cx="27" cy="33" r="2" fill="#a8231b" /></>,
  rice: <><circle cx="32" cy="32" r="17" fill="#f6d06a" /><path d="M22 28l4 1M31 22l3 3M40 27l-3 3M24 38l4-2M34 41l4-1M42 36l-1-4M31 32l4 1" stroke="#fff6dc" strokeWidth="2.6" strokeLinecap="round" /><circle cx="28" cy="33" r="3" fill="#b5561d" /><circle cx="38" cy="37" r="2.6" fill="#b5561d" /><path d="M35 24q5-1 6 4-5 1-6-4Z" fill="#5f9a3c" /></>,
  bread: <><rect x="14" y="23" width="37" height="12" rx="6" fill="#dba04c" transform="rotate(-16 32 29)" /><rect x="15" y="34" width="35" height="12" rx="6" fill="#c98936" transform="rotate(-16 32 40)" /><path d="M23 29l2 1M33 27l2 1M42 23l2 1M25 41l2 1M36 38l2 1" stroke="#8f571c" strokeWidth="2.4" strokeLinecap="round" /></>,
  chaat: <><circle cx="25" cy="26" r="8" fill="#e0a647" /><circle cx="41" cy="28" r="8" fill="#e0a647" /><circle cx="32" cy="41" r="8" fill="#e0a647" /><g fill="#6d3a12"><circle cx="25" cy="26" r="4" /><circle cx="41" cy="28" r="4" /><circle cx="32" cy="41" r="4" /></g><g fill="#5f9a3c"><circle cx="26" cy="25" r="1.7" /><circle cx="40" cy="27" r="1.7" /><circle cx="33" cy="40" r="1.7" /></g></>,
  curry: <><circle cx="32" cy="32" r="17" fill="#c8571b" /><path d="M20 30q12-11 24 2-10 11-24-2Z" fill="#de7a2e" /><rect x="24" y="26" width="7" height="7" rx="1.5" fill="#fff3d6" /><rect x="34" y="31" width="7" height="7" rx="1.5" fill="#fff3d6" /><rect x="25" y="37" width="6" height="6" rx="1.5" fill="#fff3d6" /><path d="M36 23q5-1 6 4-5 1-6-4Z" fill="#5f9a3c" /></>,
};
function Photo({ src }: { src: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  return state === 'failed' ? null : <img src={src} alt="" decoding="async" loading="lazy" className={state} onLoad={() => setState('ready')} onError={() => setState('failed')} />;
}

/** A real photo on a plate. The drawing sits underneath, so a slow or blocked photo never leaves a hole. */
export const DishArt = memo(function DishArt({ name, size = 56, shape = 'plate' }: { name: string; size?: number; shape?: 'plate' | 'tile' | 'banner' }) {
  const src = photo(name, dishKind(name), size > 500 ? 960 : size > 125 ? 500 : 250);
  return (
    <span className={`dish-art dish-${shape}`} style={{ '--d': `${size}px` } as CSSProperties} aria-hidden="true">
      <svg viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="31" fill="#e3ecd9" /><circle cx="32" cy="32" r="27" fill="#fff" /><circle cx="32" cy="32" r="23" fill="#f4f1e6" />
        {ART[dishKind(name)]}
      </svg>
      <Photo key={src} src={src} />
    </span>
  );
});
