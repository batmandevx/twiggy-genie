import type { CartView } from '../domain/cart.ts';
import type { OrderView } from '../domain/orders.ts';
import type { Diet } from '../domain/policy.ts';
import type { User } from '../domain/users.ts';
import type { Parsed } from './parse.ts';

export type PreviewView = Omit<CartView, never> & {
  expires_at: string; delivery_address: string; requires_second_confirmation: boolean; second_confirmation_reasons: string[];
};
/** What the browser receives while a turn runs. Confirmation ids are never part of it. */
export type GenieEvent =
  | { type: 'tool_start'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_end'; id: string; ok: boolean; ms: number; summary: string }
  | { type: 'text'; delta: string }
  | { type: 'replace_text'; text: string }
  | { type: 'cart'; cart: CartView }
  | { type: 'preview'; preview: PreviewView | null; second?: boolean }
  | { type: 'options'; options: DishOption[] }
  | { type: 'order'; order: OrderView }
  | { type: 'error'; message: string }
  | { type: 'done'; stats: TurnStats };
/** Another dish from this turn's search. It already passed the user's rules, and tapping it runs them again. */
export interface DishOption { id: string; name: string; restaurant: string; price: number; eta_minutes: number; rating: number; spice_level: number; veg_type: 'veg' | 'egg' | 'nonveg' }
export type Emit = (e: GenieEvent) => void;

export interface TurnStats { brain: string; tool_calls: number; ms: number; tokens_in: number; tokens_out: number; cost_usd: number }
export interface TraceStep { name: string; ok: boolean; ms: number; summary: string }
export interface ChatMessage { role: 'user' | 'assistant'; text: string; trace?: TraceStep[]; order_id?: string }

/** A question Genie asked and is waiting on. */
export type Question =
  | { kind: 'vague' }
  | { kind: 'offer'; dish_id: string; quantity: number }
  /** Drop the spending limit the user stated earlier. A yes here only leads to a preview, never to an order. */
  | { kind: 'raise' }
  /** Swap everything in the cart for this dish. */
  | { kind: 'instead'; dish_id: string; quantity: number }
  | { kind: 'replace'; dish_id: string; quantity: number };

export interface ChatState {
  messages: ChatMessage[];
  /** Set only by a successful preview, cleared by any cart change. The one thing a "yes" can act on. */
  pending: { confirmation_id: string; stage: 1 | 2 } | null;
  question: Question | null;
  /** Limits stated in this conversation. They apply until the order is placed. */
  maxTotal: number | null;
  diet: Diet | null;
  avoid: string[];
  /** Foods the user said no to in this chat. Lifted when they ask for one by name. */
  notWanted?: string[];
  /** The user has been told that a new restaurant means a new cart. */
  replaceAllowed: boolean;
  /** Dishes from recent searches, so "the second one" still means something next turn. */
  seen: { id: string; name: string; restaurant: string; price: number }[];
}
export const freshState = (): ChatState => ({ messages: [], pending: null, question: null, maxTotal: null, diet: null, avoid: [], replaceAllowed: false, seen: [] });

export type ToolResult = { ok: true; data: any } | { ok: false; error: { code: string; message: string; details?: any } };

export interface Turn {
  user: User;
  text: string;
  parsed: Parsed;
  state: ChatState;
  usual: { dish_id: string; name: string; restaurant: string; times: number; quantity: number }[];
  /** Every tool call, by any planner, goes through this gate. */
  call(name: string, args?: Record<string, unknown>): Promise<ToolResult>;
  say(delta: string): void;
  tools: { name: string; description?: string; inputSchema: any }[];
  changedCart: boolean;
  previewed: boolean;
}
export interface Usage { tokens_in: number; tokens_out: number; cost_usd: number }
export interface Brain {
  name: string;
  run(turn: Turn): Promise<Usage>;
}
