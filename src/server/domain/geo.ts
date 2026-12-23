import { AppError } from './errors.ts';

export const CITIES: Record<string, { lat: number; lng: number; address: string }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946, address: 'MG Road, Bengaluru' },
  Mumbai: { lat: 19.076, lng: 72.8777, address: 'Bandra Kurla Complex, Mumbai' },
  Delhi: { lat: 28.6139, lng: 77.209, address: 'Connaught Place, Delhi' },
  Hyderabad: { lat: 17.385, lng: 78.4867, address: 'Abids, Hyderabad' },
  Chennai: { lat: 13.0827, lng: 80.2707, address: 'Park Town, Chennai' },
  Pune: { lat: 18.5204, lng: 73.8567, address: 'Shivajinagar, Pune' },
};
const ALIASES: Record<string, string> = { bangalore: 'Bengaluru', bombay: 'Mumbai', 'new delhi': 'Delhi', madras: 'Chennai', poona: 'Pune' };

export function normaliseCity(input: string): string {
  const s = input.trim().toLowerCase();
  const city = ALIASES[s] ?? Object.keys(CITIES).find((c) => c.toLowerCase() === s);
  if (!city) throw new AppError('UNKNOWN_CITY', `Twiggy delivers in ${Object.keys(CITIES).join(', ')}.`, 400);
  return city;
}

type Point = { lat: number; lng: number };
export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Roads are longer than straight lines (x1.3) and a scooter averages 25 km/h in city traffic. */
const ROAD_FACTOR = 1.3;
const RIDER_KMPH = 25;
export const travelMinutes = (a: Point, b: Point) => Math.max(1, Math.ceil(((distanceKm(a, b) * ROAD_FACTOR) / RIDER_KMPH) * 60));

export const DELIVERY_RADIUS_KM = 25;

export function isWithinHours(openHours: string, now = new Date()): boolean {
  const m = openHours.match(/^(\d\d):(\d\d)-(\d\d):(\d\d)$/);
  if (!m) return true;
  const ist = new Date(now.getTime() + 5.5 * 3600_000);
  const t = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const [from, to] = [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
  return from <= to ? t >= from && t < to : t >= from || t < to; // 18:00-02:00 wraps midnight
}
