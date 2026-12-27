import type { Db } from '../db.ts';
import { usualDishes } from '../domain/orders.ts';
import { issueToken, type User } from '../domain/users.ts';
import { connectMcp } from './mcpClient.ts';
import { isNo, isYes, parse } from './parse.ts';
import { answerQuestion, rulesBrain } from './rules.ts';
import { freshState, type Brain, type ChatState, type DishOption, type Emit, type ToolResult, type TraceStep, type Turn, type Usage } from './types.ts';

const HOUR = 3_600_000;
const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const HISTORY = 40;

export interface GenieOptions { db: Db; mcpUrl: string; brains: Brain[] }

export class Genie {
  private tokens = new Map<string, { token: string; until: number }>();
  private busy = new Set<string>();
  constructor(private o: GenieOptions) {}

  get brainName() { return (this.o.brains[0] ?? rulesBrain).name; }

  private async load(userId: string): Promise<ChatState> {
    const [row] = await this.o.db.query('SELECT state FROM conversations WHERE user_id=$1', [userId]);
    return { ...freshState(), ...(row?.state ?? {}) };
  }
  private save(userId: string, state: ChatState) {
    state.messages = state.messages.slice(-HISTORY);
    return this.o.db.query(
      'INSERT INTO conversations (user_id,state) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET state=$2,updated_at=now()',
      [userId, JSON.stringify(state)],
    );
  }
  history = async (userId: string) => (await this.load(userId)).messages;
  reset = (userId: string) => this.save(userId, freshState());

  private async mcpToken(userId: string): Promise<string> {
    const cached = this.tokens.get(userId);
    if (cached && cached.until > Date.now()) return cached.token;
    const { token } = await issueToken(this.o.db, userId, 'mcp', 'genie', HOUR);
    this.tokens.set(userId, { token, until: Date.now() + HOUR / 2 });
    return token;
  }

  async turn(user: User, text: string, emit: Emit): Promise<void> {
    if (this.busy.has(user.id)) { emit({ type: 'error', message: 'Genie is still working on your last message.' }); return; }
    this.busy.add(user.id);
    try {
      await this.runTurn(user, text, emit);
    } finally {
      this.busy.delete(user.id);
    }
  }

  private async runTurn(user: User, text: string, emit: Emit): Promise<void> {
    const started = performance.now();
    const state = await this.load(user.id);
    const parsed = parse(text);
    const mcp = await connectMcp(this.o.mcpUrl, await this.mcpToken(user.id));
    const trace: TraceStep[] = [];
    let reply = '';
    let orderId: string | undefined;
    let sawConflict = false;
    let options: DishOption[] = [];
    let inCart: string[] = [];
    let calls = 0;

    // Limits the user states are remembered here and attached to tool calls below, whatever the planner does.
    if (parsed.maxTotal) state.maxTotal = parsed.maxTotal;
    else if (parsed.dropLimit) state.maxTotal = null;
    if (parsed.diet) state.diet = parsed.diet;
    state.avoid = [...new Set([...state.avoid, ...parsed.avoid])];

    state.notWanted = [...new Set([...(state.notWanted ?? []), ...parsed.notWanted])].filter((w) => !parsed.terms.includes(w));

    const run = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
      const id = `t${++calls}`;
      const { confirmation_id: _hidden, ...shown } = args;
      emit({ type: 'tool_start', id, name, args: shown });
      const t0 = performance.now();
      const r = await mcp.call(name, args).catch((e): ToolResult => ({ ok: false, error: { code: 'TOOL_FAILED', message: String(e.message ?? e) } }));
      const step: TraceStep = { name, ok: r.ok, ms: Math.round(performance.now() - t0), summary: summarise(name, r) };
      trace.push(step);
      emit({ type: 'tool_end', id, ok: step.ok, ms: step.ms, summary: step.summary });
      return r;
    };

    const turn: Turn = {
      user, text, parsed, state, changedCart: false, previewed: false,
      usual: await usualDishes(this.o.db, user.id),
      // The planner cannot even see place_order. See confirm() below.
      tools: (await mcp.tools()).filter((t) => t.name !== 'place_order'),
      say: (delta) => { reply += delta; emit({ type: 'text', delta }); },
      call: async (name, input = {}) => {
        const args = { ...input };
        if (name === 'place_order') return refuse('NOT_AVAILABLE', 'Only the user can place an order, by saying yes to the preview.');
        if (name === 'cancel_order' && !/cancel|radd/i.test(text)) return refuse('NOT_ASKED', 'The user did not ask to cancel an order in this message.');
        if (['search_restaurants', 'get_menu', 'add_to_cart'].includes(name)) {
          if (state.diet) args.diet = state.diet;
          // The cart remembers what it is told to avoid, which is right for an allergy and wrong for "not today".
          // So a dislike is applied where dishes are found, and never written to the cart.
          const no = [...state.avoid, ...(name === 'add_to_cart' ? [] : state.notWanted!)];
          if (no.length) args.avoid_allergens = [...new Set([...((args.avoid_allergens as string[]) ?? []), ...no])];
        }
        if (name === 'preview_order' && state.maxTotal) args.max_total = Math.min(state.maxTotal, (args.max_total as number) ?? Infinity);
        if (args.replace_cart && !state.replaceAllowed && !parsed.startOver) delete args.replace_cart; // first hit the conflict and ask

        const r = await run(name, args);
        // "Not labelled, checked by name only" is a warning for allergies. A dish someone merely does not fancy needs none.
        if (r.ok && Array.isArray(r.data.warnings)) r.data.warnings = r.data.warnings.filter((w: string) => !state.notWanted!.some((n) => w.includes(`do not label ${n}.`)));
        if (name === 'add_to_cart' && r.ok) {
          inCart = r.data.items.map((i: any) => i.dish_id);
          turn.changedCart = true;
          turn.previewed = false;
          state.pending = null; // whatever was previewed is no longer what is in the cart
          emit({ type: 'preview', preview: null });
          emit({ type: 'cart', cart: r.data });
        }
        if (!r.ok && r.error.code === 'CART_RESTAURANT_CONFLICT') sawConflict = true;
        if (name === 'preview_order') turn.previewed = true; // tried, and the planner has the answer to report
        if (name === 'preview_order' && r.ok) {
          const { confirmation_id, next_step: _n, ...preview } = r.data;
          state.pending = { confirmation_id, stage: 1 };
          emit({ type: 'preview', preview });
          return { ok: true, data: preview }; // the planner never holds the id
        }
        if (name === 'search_restaurants' && r.ok) {
          if (r.data.restaurants.length) options = r.data.restaurants.flatMap((x: any) => x.matching_dishes.map((d: any) => ({ id: d.id, name: d.name, restaurant: x.name, price: d.price, eta_minutes: d.eta_minutes, rating: d.rating, spice_level: d.spice_level, veg_type: d.veg_type })));
          state.seen = r.data.restaurants.flatMap((x: any) => x.matching_dishes.map((d: any) => ({ id: d.id, name: d.name, restaurant: x.name, price: d.price }))).slice(0, 12);
        }
        if ((name === 'track_order' || name === 'cancel_order') && r.ok) {
          orderId = r.data.order_id;
          emit({ type: 'order', order: r.data });
        }
        return r;
      },
    };

    let usage: Usage = { tokens_in: 0, tokens_out: 0, cost_usd: 0 };
    let brain = 'code';
    const question = state.question;
    state.question = null;
    // Consent only counts for a preview shown in the reply right before this message. If the talk moved on
    // ("anything cheaper?" ... "yes"), that yes was for something else.
    const pending = state.pending;
    state.pending = null;

    /** The only call to place_order in the whole agent. Reached by the user's own plain yes to a live preview. */
    const confirm = async (permit: NonNullable<ChatState['pending']>) => {
      const r = await run('place_order', { confirmation_id: permit.confirmation_id });
      if (!r.ok) {
        const shown = await turn.call('preview_order');
        turn.say(shown.ok ? `${r.error.message.replace(/ Call preview_order.*/, '')} Here is a fresh preview: ${rs(shown.data.total)} from ${shown.data.restaurant.name}. Shall I place it?` : shown.error.message);
        return;
      }
      if (!r.data.placed) {
        state.pending = { confirmation_id: r.data.confirmation_id, stage: 2 };
        emit({ type: 'preview', preview: await currentPreview(), second: true });
        const why = r.data.reasons.includes('HIGH_VALUE') ? 'above ₹2,000' : `over your usual ${rs(user.profile.budget!)} budget`;
        turn.say(parsed.hinglish ? `Ek baar phir confirm kar dijiye: total ${rs(r.data.total)} hai, jo ${why} hai. Pakka order kar doon?` : `Checking once more, because ${rs(r.data.total)} is ${why}. Are you sure you want to place this order?`);
        return;
      }
      const o = r.data.order;
      orderId = o.order_id;
      Object.assign(state, { maxTotal: null, diet: null, avoid: [], notWanted: [], replaceAllowed: false });
      emit({ type: 'order', order: o });
      const cart = await run('view_cart', {});
      if (cart.ok) emit({ type: 'cart', cart: cart.data });
      turn.say(parsed.hinglish ? `Order ho gaya! ${o.restaurant.name} se ${rs(o.total)} ka khana lagbhag ${o.eta_minutes} minute mein aa jayega.` : `Ordered. ${o.restaurant.name} is on it, ${rs(o.total)}, about ${o.eta_minutes} minutes. I will keep the status updated here.`);
    };
    const currentPreview = async () => {
      const cart = await mcp.call('view_cart', {});
      return cart.ok ? { ...cart.data, expires_at: '', delivery_address: user.profile.address_line, requires_second_confirmation: true, second_confirmation_reasons: [] } : null;
    };

    try {
      const consents = isYes(text) && !parsed.edit;
      if (pending && consents) await confirm(pending);
      else if (pending && isNo(text)) {
        turn.say(parsed.hinglish ? 'Theek hai, order nahi kiya. Cart waise hi hai. Kuch badalna hai?' : 'Not ordered. Your cart is still there. What would you like to change?');
      } else if (question && question.kind !== 'vague' && consents) {
        if (question.kind === 'replace') state.replaceAllowed = true;
        await answerQuestion(turn, question);
      } else if (await this.shouldAsk(turn, question?.kind === 'vague')) {
        state.question = { kind: 'vague' };
        turn.say(clarify(turn));
      } else {
        ({ usage, brain } = await this.think(turn));
      }

      // A changed cart is always followed by a preview, even if the planner forgot.
      if (turn.changedCart && !turn.previewed && !state.question) {
        const r = await turn.call('preview_order');
        if (!r.ok && r.error.code !== 'CART_EMPTY' && !reply.includes(r.error.message)) turn.say(`\n\n${r.error.message.replace(/ No confirmation was issued\./, '')} Should I change something?`);
      }
      if (brain !== 'code' && !trace.some((s) => s.name === 'place_order') && CLAIMS_ORDER.test(reply)) {
        reply = state.pending ? 'Your order is ready but not placed yet. Check the preview and say yes to place it.' : 'Nothing has been ordered yet. What would you like?';
        emit({ type: 'replace_text', text: reply });
      }
    } finally {
      await mcp.close().catch(() => {});
    }

    const others = pickOptions(options.filter((o) => !inCart.includes(o.id) && !reply.includes(`${o.name} from ${o.restaurant}`)));
    if (others.length && !orderId) emit({ type: 'options', options: others });
    if (pending && !state.pending) emit({ type: 'preview', preview: null }); // take the old card's buttons away
    state.replaceAllowed = sawConflict;
    state.messages.push({ role: 'user', text }, { role: 'assistant', text: reply.trim(), trace, ...(orderId ? { order_id: orderId } : {}) });
    await this.save(user.id, state);
    emit({ type: 'done', stats: { brain, tool_calls: calls, ms: Math.round(performance.now() - started), ...usage } });
  }

  /** Ask or act. Ask only when there is nothing to choose by, and never twice in a row. */
  private async shouldAsk(t: Turn, justAsked: boolean): Promise<boolean> {
    if (justAsked) return false;
    if (t.parsed.vague) return !isYes(t.text) && !isNo(t.text) && !/\?|\b(who|what|why|how|when|which)\b/i.test(t.text);
    const e = t.parsed.edit;
    if (e && e.kind !== 'swap') {
      const [row] = await this.o.db.query('SELECT 1 AS x FROM cart_items WHERE user_id=$1 LIMIT 1', [t.user.id]);
      return !row;
    }
    return false;
  }

  /** Tries each provider in order, then the rules planner. */
  private async think(t: Turn): Promise<{ usage: Usage; brain: string }> {
    for (const b of this.o.brains) {
      try {
        return { usage: await b.run(t), brain: b.name };
      } catch (e: any) {
        console.error(`${b.name} failed:`, e.message);
        // Running another planner on top of a half-changed cart could add things twice.
        if (t.changedCart) return { usage: { tokens_in: 0, tokens_out: 0, cost_usd: 0 }, brain: b.name };
      }
    }
    return { usage: await rulesBrain.run(t), brain: rulesBrain.name };
  }
}

const refuse = (code: string, message: string): ToolResult => ({ ok: false, error: { code, message } });
const CLAIMS_ORDER = /\b(order (has been|is|was|is now) (successfully )?(placed|confirmed)|(placed|confirmed) your order|order placed)\b/i;

function clarify(t: Turn): string {
  const hi = t.parsed.hinglish;
  const e = t.parsed.edit;
  if (e) {
    if (e.kind === 'set') return hi ? `${e.quantity} kya? Cart abhi khali hai.` : `Your cart is empty. ${e.quantity} of which dish?`;
    return hi ? 'Cart abhi khali hai. Kaunsi dish chahiye?' : 'Your cart is empty. Which dish do you want?';
  }
  return hi ? 'Kya mann hai: kuch teekha, kuch halka, ya meetha?' : 'What are you in the mood for: something spicy, something light, or a dessert?';
}

function summarise(name: string, r: ToolResult): string {
  if (!r.ok) return r.error.message;
  const d = r.data;
  switch (name) {
    case 'search_restaurants': {
      const blocked = d.blocked_matches.length ? `, ${d.blocked_matches.map((b: any) => b.name).join(', ')} ruled out for you` : '';
      return `${d.total_restaurants} ${d.total_restaurants === 1 ? 'restaurant' : 'restaurants'} with safe matches${blocked}`;
    }
    case 'get_menu': return `${d.restaurant.name}: ${d.dishes.filter((x: any) => x.allowed_for_user).length} of ${d.dishes.length} dishes suit you`;
    case 'add_to_cart':
    case 'view_cart': return d.items.length ? `${d.items.map((i: any) => `${i.quantity} × ${i.name}`).join(', ')}, ₹${d.total}` : 'Cart is empty';
    case 'preview_order': return `₹${d.total}, ${d.eta_minutes} min, waiting for your yes`;
    case 'place_order': return d.placed ? `Placed, ₹${d.total}` : 'Needs a second yes';
    default: return `${d.restaurant.name}: ${d.status.toLowerCase().replace(/_/g, ' ')}`;
  }
}

/** Up to three different dishes, from different restaurants where possible. */
export function pickOptions(all: DishOption[], n = 3): DishOption[] {
  const base = (o: DishOption) => o.name.replace(/ \(.*\)$/, '');
  const picked: DishOption[] = [];
  for (const fresh of [(o: DishOption) => picked.every((p) => base(p) !== base(o) && p.restaurant !== o.restaurant), (o: DishOption) => picked.every((p) => base(p) !== base(o))]) {
    for (const o of all) if (picked.length < n && fresh(o)) picked.push(o);
  }
  return picked;
}
