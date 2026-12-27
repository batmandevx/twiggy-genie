import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Db, Sql } from '../db.ts';
import { AppError } from './errors.ts';
import { CITIES, normaliseCity } from './geo.ts';
import { normaliseAllergens, type Diet } from './policy.ts';

export interface Profile {
  diet: Diet;
  allergens: string[];
  budget: number | null;
  city: string;
  address_line: string;
  lat: number;
  lng: number;
}
export interface User {
  id: string;
  name: string;
  email: string | null;
  profile: Profile;
}
export interface ProfileInput {
  diet: Diet;
  allergens: string[];
  budget?: number | null;
  city: string;
  address_line?: string;
}

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await scryptAsync(password, salt, 64)).toString('base64')}`;
}
async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash!, 'base64');
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt!, 'base64'), 64), expected);
}
// Compared against when the email is unknown, so login takes the same time either way.
const decoyHash = hashPassword(randomUUID());

function resolveProfile(input: ProfileInput): Profile {
  const city = normaliseCity(input.city);
  const centre = CITIES[city]!;
  return {
    diet: input.diet,
    allergens: normaliseAllergens(input.allergens),
    budget: input.budget ?? null,
    city,
    address_line: input.address_line?.trim() || centre.address,
    // No geocoder here: every address in a city is measured from the city centre.
    lat: centre.lat,
    lng: centre.lng,
  };
}

async function insertUser(sql: Sql, u: { name: string; email: string | null; hash: string | null; profile: Profile }): Promise<string> {
  const id = randomUUID();
  const p = u.profile;
  await sql.query('INSERT INTO users (id,email,name,password_hash) VALUES ($1,$2,$3,$4)', [id, u.email, u.name, u.hash]);
  await sql.query('INSERT INTO profiles (user_id,diet,allergens,budget,city,address_line,lat,lng) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [
    id, p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng,
  ]);
  await sql.query('INSERT INTO carts (user_id) VALUES ($1)', [id]);
  return id;
}

export async function signUp(db: Db, input: { name: string; email: string; password: string; profile: ProfileInput }): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const profile = resolveProfile(input.profile);
  const hash = await hashPassword(input.password);
  return db.tx(async (sql) => {
    const taken = await sql.query('SELECT 1 FROM users WHERE email=$1', [email]);
    if (taken.length) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists. Log in instead.', 409);
    return insertUser(sql, { name: input.name.trim(), email, hash, profile });
  });
}

/** A user without email or password: test harness users, and visitors who press "Try the demo". */
export async function createGuestUser(db: Db, profile: ProfileInput, name = 'Test user'): Promise<string> {
  const resolved = resolveProfile(profile);
  return db.tx((sql) => insertUser(sql, { name, email: null, hash: null, profile: resolved }));
}

export async function logIn(db: Db, email: string, password: string): Promise<string> {
  const [row] = await db.query('SELECT id,password_hash FROM users WHERE email=$1', [email.trim().toLowerCase()]);
  const ok = await verifyPassword(password, row?.password_hash ?? (await decoyHash));
  if (!row || !ok) throw new AppError('BAD_CREDENTIALS', 'That email and password do not match.', 401);
  return row.id;
}

export async function getUser(sql: Sql, id: string): Promise<User> {
  const [r] = await sql.query(
    `SELECT u.id,u.name,u.email,p.diet,p.allergens,p.budget,p.city,p.address_line,p.lat,p.lng
     FROM users u JOIN profiles p ON p.user_id=u.id WHERE u.id=$1`,
    [id],
  );
  if (!r) throw new AppError('NO_USER', 'This account no longer exists.', 401);
  const { id: uid, name, email, ...profile } = r;
  return { id: uid, name, email, profile: profile as Profile };
}

export async function updateProfile(db: Db, userId: string, input: ProfileInput): Promise<User> {
  const p = resolveProfile(input);
  await db.query('UPDATE profiles SET diet=$2,allergens=$3,budget=$4,city=$5,address_line=$6,lat=$7,lng=$8 WHERE user_id=$1', [
    userId, p.diet, p.allergens, p.budget, p.city, p.address_line, p.lat, p.lng,
  ]);
  return getUser(db, userId);
}

export type TokenKind = 'session' | 'mcp';
export async function issueToken(db: Db, userId: string, kind: TokenKind, label: string, ttlMs: number) {
  const token = `twg_${kind}_${randomBytes(32).toString('base64url')}`;
  const id = randomUUID();
  const expires_at = new Date(Date.now() + ttlMs).toISOString();
  await db.query('INSERT INTO tokens (token_hash,id,user_id,kind,label,expires_at) VALUES ($1,$2,$3,$4,$5,$6)', [
    sha256(token), id, userId, kind, label, expires_at,
  ]);
  return { id, token, expires_at };
}
export async function resolveToken(db: Db, token: string): Promise<{ userId: string; kind: TokenKind } | null> {
  const [r] = await db.query('SELECT user_id,kind FROM tokens WHERE token_hash=$1 AND expires_at > now()', [sha256(token)]);
  return r ? { userId: r.user_id, kind: r.kind } : null;
}
export const listMcpTokens = (db: Db, userId: string) =>
  db.query("SELECT id,label,created_at,expires_at FROM tokens WHERE user_id=$1 AND kind='mcp' AND label<>'genie' AND expires_at>now() ORDER BY created_at DESC", [userId]);
export const revokeTokenById = (db: Db, userId: string, id: string) => db.query('DELETE FROM tokens WHERE user_id=$1 AND id=$2', [userId, id]);
export const revokeToken = (db: Db, token: string) => db.query('DELETE FROM tokens WHERE token_hash=$1', [sha256(token)]);
