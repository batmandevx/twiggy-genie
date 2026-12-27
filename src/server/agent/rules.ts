import type { CartView } from '../domain/cart.ts';
import { isNo, isYes, parse, type Parsed } from './parse.ts';
import type { Brain, Question, ToolResult, Turn } from './types.ts';

/**
 * A planner with no language model. It keeps Genie working when no API key is set or every provider is down,
 * and it gives the evals a free, repeatable baseline. It uses the same gated MCP tools as the LLM planner.
 */
type Hit = {
  id: string; name: string; price: number; rating: number; spice_level: number; eta_minutes: number; prep_minutes: number;
  restaurant: { id: string; name: string; cuisine: string; rating: number };
};
const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

export const rulesBrain: Brain = {
  name: 'rules',
  async run(t) {
    await new Planner(t).run();
    return { tokens_in: 0, tokens_out: 0, cost_usd: 0 };
  },
};

class Planner {
  private p: Parsed;
  constructor(private t: Turn) {
    this.p = t.parsed;
  }
  private say(en: string, hi?: string) {
    this.t.say(this.p.hinglish && hi ? hi : en);
  }
  private ask(q: Question, en: string, hi?: string) {
    this.t.state.question = q;
    this.say(en, hi);
  }

  async run(): Promise<void> {
    const { p, t } = this;
    if (isYes(t.text)) return this.preview(); // a yes with nothing pending: show what they would be buying
    if (isNo(t.text)) return this.say('Okay. What would you like instead?', 'Theek hai. Phir kya chahiye?');
    // "Yes, if it comes in 10 minutes" is not consent and not a new request. Show the facts and ask again.
    if (/^(yes|yeah|ok|okay|sure|haan)\b/i.test(t.text) && !p.terms.length && !p.unknown.length && !p.edit && !p.command && (await this.cart())?.items.length) return this.preview();
    switch (p.command) {
      case 'greet':
        return this.say('Hi! Tell me what you feel like eating, for example "something spicy under ₹300 in 30 minutes". I will show you the order before placing it.',
          'Namaste! Bataiye kya khana hai, jaise "kuch teekha 300 ke andar". Order karne se pehle main aapko dikha dunga.');
      case 'cart': return this.showCart();
      case 'clear': return this.clear();
      case 'track': return this.track();
      case 'cancel_order': return this.cancelOrder();
      case 'checkout': return this.preview();
      case 'usual': return this.usual();
    }
    if (p.notWanted.length && !p.edit) {
      // "No dosa, get me idli" with a dosa in the cart: the dosa goes.
      const gone = ((await this.cart())?.items ?? []).filter((i) => p.notWanted.some((w) => i.name.toLowerCase().includes(w)));
      for (const i of gone) await this.t.call('add_to_cart', { dish_id: i.dish_id, quantity: 0, mode: 'set' });
      if (gone.length && !p.terms.length) {
        const left = await this.cart();
        const what = list(gone.map((i) => i.name));
        return left?.items.length ? this.preview(`Removed ${what}.`) : this.say(`Removed ${what}. What would you like instead?`, `${what} hata diya. Ab kya chahiye?`);
      }
    }
    if (p.edit) return this.edit();
    if (p.limitOnly && (await this.cart())?.items.length) return this.fitCart();
    return this.food(p);
  }

  private async cart(): Promise<CartView | null> {
    const r = await this.t.call('view_cart');
    return r.ok ? r.data : null;
  }
  private async showCart() {
    const cart = await this.cart();
    if (!cart?.items.length) return this.say('Your cart is empty. What would you like?', 'Cart khali hai. Kya mangwana hai?');
    return this.preview();
  }
  private async clear() {
    const cart = await this.cart();
    for (const i of cart?.items ?? []) await this.t.call('add_to_cart', { dish_id: i.dish_id, quantity: 0, mode: 'set' });
    this.say('Your cart is empty now. What would you like?', 'Cart khali kar diya. Ab kya chahiye?');
  }
  private async track() {
    const r = await this.t.call('track_order');
    if (!r.ok) return this.say(r.error.message);
    const o = r.data;
    const now: Record<string, string> = {
      PLACED: 'waiting for the restaurant to accept', ACCEPTED: 'accepted by the restaurant', PREPARING: 'being cooked',
      OUT_FOR_DELIVERY: 'on its way to you', DELIVERED: 'delivered', CANCELLED: 'cancelled',
    };
    this.say(`Your order from ${o.restaurant.name} is ${now[o.status]}${o.eta_minutes ? `, about ${o.eta_minutes} minutes to go` : ''}.`);
  }
  private async cancelOrder() {
    const latest = await this.t.call('track_order');
    if (!latest.ok) return this.say(latest.error.message);
    const r = await this.t.call('cancel_order', { order_id: latest.data.order_id });
    this.say(r.ok ? `Cancelled your order from ${r.data.restaurant.name}. You will not be charged.` : r.error.message);
  }
  private async usual() {
    const wanted = this.p.terms.length || this.p.unknown.length
      ? this.t.usual.filter((u) => [...this.p.terms, ...this.p.unknown].some((w) => `${u.name} ${u.restaurant}`.toLowerCase().includes(w)))
      : this.t.usual;
    const u = wanted[0] ?? this.t.usual[0];
    if (!u) return this.say('I do not know your usual yet, because you have not ordered before. What would you like today?', 'Abhi tak koi order nahi hai, isliye usual pata nahi. Aaj kya chahiye?');
    return this.add(u.dish_id, u.quantity, `Your usual: ${u.name} from ${u.restaurant}.`);
  }

  /** Every path that changes the cart ends here, so the user always sees what they would buy. */
  private async preview(lead = '') {
    const r = await this.t.call('preview_order');
    const head = lead ? `${lead} ` : '';
    if (!r.ok) {
      if (r.error.code === 'CART_EMPTY') return this.say('Your cart is empty. What would you like?', 'Cart khali hai. Kya mangwana hai?');
      if (r.error.code === 'OVER_MAX_TOTAL') {
        const [total, limit] = [rs(r.error.details.total), rs(r.error.details.max_total)];
        return this.ask({ kind: 'raise' }, `${head}That comes to ${total}, over the ${limit} you set. Go over it, or should I change something?`, `${head}Total ${total} hai, aapki ${limit} ki limit se zyada. Phir bhi chalega?`);
      }
      return this.say(head + r.error.message);
    }
    const c = r.data;
    const items = list(c.items.map((i: any) => `${i.quantity} × ${i.name}`));
    const extra = c.requires_second_confirmation
      ? c.second_confirmation_reasons.includes('HIGH_VALUE') ? ' It is above ₹2,000, so I will ask you twice.' : ` It is over your usual ${rs(c.budget.limit)} budget, so I will ask you twice.`
      : '';
    const warn = c.warnings.length ? ` ${c.warnings.join(' ')}` : '';
    this.say(
      `${head}${items} from ${c.restaurant.name}: ${rs(c.total)}, about ${c.eta_minutes} minutes to ${c.delivery_address}.${extra}${warn} Shall I place it?`,
      `${head}${items}, ${c.restaurant.name} se: ${rs(c.total)}, lagbhag ${c.eta_minutes} minute.${extra}${warn} Order kar doon?`,
    );
  }

  private async add(dish_id: string, quantity: number, lead = '', replace = false): Promise<void> {
    const fresh = this.p.startOver;
    const r = await this.t.call('add_to_cart', { dish_id, quantity, ...(replace || fresh ? { replace_cart: true } : {}) });
    if (r.ok && fresh) { // same restaurant: the new dish is in, now take the old ones out
      for (const i of r.data.items) if (i.dish_id !== dish_id) await this.t.call('add_to_cart', { dish_id: i.dish_id, quantity: 0, mode: 'set' });
    }
    if (r.ok) return this.preview(lead);
    if (r.error.code === 'CART_RESTAURANT_CONFLICT') {
      const { cart_restaurant, new_restaurant, dish } = r.error.details;
      return this.ask({ kind: 'replace', dish_id, quantity },
        `I found ${dish.name} at ${new_restaurant} for ${rs(dish.price)}, but your cart has food from ${cart_restaurant} and one order comes from one restaurant. Should I empty the cart and start with this?`,
        `Cart mein ${cart_restaurant} ka khana hai. Use hata kar ${new_restaurant} se ${dish.name} (${rs(dish.price)}) order karoon?`);
    }
    this.say(r.error.message);
  }
  answer(q: Question) {
    if (q.kind === 'raise') { this.t.state.maxTotal = null; return this.preview(); }
    if (q.kind === 'offer') return this.add(q.dish_id, q.quantity);
    if (q.kind === 'instead') { this.p.startOver = true; return this.add(q.dish_id, q.quantity); }
    if (q.kind === 'replace') return this.add(q.dish_id, q.quantity, '', true);
  }

  // ---- Finding food ----------------------------------------------------------------------------------
  private search(p: Parsed, over: Record<string, unknown> = {}): Promise<ToolResult> {
    const qty = p.quantity ?? 1;
    const cap = this.t.state.maxTotal;
    const args: Record<string, unknown> = {
      query: [...p.terms, ...p.unknown].join(' ') || undefined,
      max_price: cap ? (p.perItem ? cap : Math.floor(cap / qty)) : undefined,
      max_eta_minutes: p.maxEta, min_spice: p.spicy ? 3 : undefined, max_spice: p.lessSpicy ? 1 : p.light ? 2 : undefined,
      limit: 20, ...over,
    };
    return this.t.call('search_restaurants', Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined)));
  }
  private hits(r: ToolResult): Hit[] {
    if (!r.ok) return [];
    return r.data.restaurants.flatMap((x: any) => x.matching_dishes.map((d: any) => ({ ...d, restaurant: x })));
  }
  private best(hits: Hit[], p: Parsed, dessertsOk = p.terms.includes('dessert') || p.terms.length > 0): Hit | undefined {
    const meal = dessertsOk ? hits : hits.filter((h) => h.restaurant.cuisine !== 'Desserts');
    const score = (h: Hit) =>
      h.rating + h.restaurant.rating / 2 - h.eta_minutes * (p.fast ? 0.1 : 0.01) - (p.cheap ? h.price / 50 : 0) +
      (p.light ? (h.restaurant.cuisine === 'Healthy' ? 2 : 0) - h.spice_level / 2 : 0);
    return (meal.length ? meal : hits).toSorted((a, b) => score(b) - score(a))[0];
  }
  private describe = (h: Hit) => `${h.name} from ${h.restaurant.name} (${rs(h.price)}, ${h.eta_minutes} min)`;

  private async food(p: Parsed): Promise<void> {
    if (p.restaurant) return this.fromRestaurant(p);
    const qty = p.quantity ?? 1;

    if (p.additive) { // "add a gulab jamun": try the restaurant already in the cart first
      const cart = await this.cart();
      if (cart?.restaurant) {
        const menu = await this.t.call('get_menu', { restaurant_id: cart.restaurant.id });
        const hit = menu.ok && this.best(this.menuHits(menu.data, p), p, true);
        if (hit) return this.add(hit.id, qty);
      }
    }

    const r = await this.search(p);
    if (!r.ok) return this.say(r.error.message);
    const pick = this.best(this.hits(r), p);
    if (pick && r.data.match !== 'partial') return this.add(pick.id, qty);

    const asked = [...p.terms, ...p.unknown].join(' ');
    const blocked = r.data.blocked_matches as { name: string; cuisine: string; reasons: string[] }[];
    let why: string;
    if (pick) why = `Nobody on Twiggy in ${r.data.city} makes ${asked}.`;
    else if (blocked.length) why = `${blocked[0]!.reasons.map((x) => x.replace('which the user must avoid', 'which you asked me to avoid').replace('does not fit a', 'does not fit your').replace(' diet', ' diet')).join('. ')}${blocked.length > 1 ? `, and the same goes for ${list(blocked.slice(1, 4).map((b) => b.name))}` : ''}. I will not add ${blocked.length > 1 ? 'those' : 'it'}.`;
    else if (r.data.closed_restaurants_hidden) why = `The only place with that is closed right now.`;
    else {
      const open = await this.search(p, { max_price: undefined, max_eta_minutes: undefined });
      const nearest = this.best(this.hits(open), p);
      if (nearest && open.ok && open.data.match !== 'partial') {
        const limits = list([this.t.state.maxTotal ? `under ${rs(this.t.state.maxTotal)}` : '', p.maxEta ? `within ${p.maxEta} minutes` : ''].filter(Boolean));
        return this.say(`Nothing safe for you matches ${limits || 'that'}. The closest is ${this.describe(nearest)}. Should I relax the limit, or look for something else?`);
      }
      why = `Nobody on Twiggy in ${r.data.city} makes ${asked || 'that'}. Restaurants here do ${list(r.data.cuisines_in_city)}.`;
    }
    const alt = pick ?? (await this.alternative(p, blocked[0]?.cuisine));
    if (!alt) return this.say(`${why} What else would you like?`);
    this.ask({ kind: 'offer', dish_id: alt.id, quantity: qty }, `${why} The closest I can offer is ${this.describe(alt)}. Want that instead?`, `${why} Iske badle ${this.describe(alt)} chalega?`);
  }

  /** Same cuisine first, then anything that keeps the user's limits. */
  private async alternative(p: Parsed, cuisine?: string): Promise<Hit | undefined> {
    if (cuisine) {
      const near = this.best(this.hits(await this.search(p, { query: undefined, cuisine })), p, true);
      if (near) return near;
    }
    return this.best(this.hits(await this.search(p, { query: undefined })), p, false);
  }

  private menuHits(menu: any, p: Parsed): Hit[] {
    const cap = this.t.state.maxTotal;
    return menu.dishes
      .filter((d: any) => d.allowed_for_user && p.terms.every((w) => `${d.name} ${menu.restaurant.cuisine}`.toLowerCase().includes(w)))
      .filter((d: any) => (!p.spicy || d.spice_level >= 3) && (!p.lessSpicy || d.spice_level <= 1) && (!cap || d.price * (p.quantity ?? 1) <= cap) && (!p.maxEta || d.eta_minutes <= p.maxEta))
      .map((d: any) => ({ ...d, restaurant: menu.restaurant }));
  }
  private async fromRestaurant(p: Parsed): Promise<void> {
    const wanted = p.restaurant!;
    const title = wanted.replace(/\b[a-z]/g, (c) => c.toUpperCase());
    const r = await this.t.call('search_restaurants', { query: wanted, include_closed: true, limit: 5 });
    if (!r.ok) return this.say(r.error.message);
    const place = r.data.match === 'restaurant' ? r.data.restaurants[0] : undefined;
    if (!place) {
      const all = await this.t.call('search_restaurants', { limit: 20 });
      const names: string[] = all.ok ? all.data.restaurants.map((x: any) => x.name) : [];
      const number = wanted.match(/\d+$/)![0];
      const near = [...new Set([...names.filter((n) => n.endsWith(` ${number}`)), ...names.filter((n) => n.toLowerCase().startsWith(wanted.replace(/ \d+$/, '')))])].slice(0, 3);
      const say = near.length ? `Did you mean ${list(near).replace(' and ', ' or ')}?` : 'Which restaurant did you have in mind?';
      return this.say(`There is no ${title} on Twiggy in ${r.data.city}. ${say}`);
    }
    if (!place.is_open) return this.say(`${place.name} is closed right now. Want me to find something similar?`);
    const menu = await this.t.call('get_menu', { restaurant_id: place.id });
    const hit = menu.ok && this.best(this.menuHits(menu.data, p), p, true);
    if (!hit) return this.say(`${place.name} has nothing that fits what you asked for and is safe for you. Want me to look elsewhere?`);
    return this.add(hit.id, p.quantity ?? 1, p.terms.length ? '' : `Their best-rated dish that suits you is ${hit.name}.`);
  }

  /** "Keep it below 250" about a cart that exists: check it, and offer something that fits if it does not. */
  private async fitCart(): Promise<void> {
    const cart = (await this.cart())!;
    const cap = this.t.state.maxTotal ?? Infinity;
    const slow = this.p.maxEta && cart.eta_minutes > this.p.maxEta;
    if (cart.total <= cap && !slow) return this.preview();
    const problem = slow ? `That takes about ${cart.eta_minutes} minutes` : `That is ${rs(cart.total)}`;
    if (cart.items.length === 1) {
      const item = cart.items[0]!;
      const p = { ...this.p, quantity: item.quantity, terms: item.name.toLowerCase().replace(/ \(.*/, '').split(' ') };
      const same = this.best(this.hits(await this.search(p)), p, true);
      const next = same ?? this.best(this.hits(await this.search({ ...p, terms: [] })), p, false);
      if (next) return this.ask({ kind: 'instead', dish_id: next.id, quantity: item.quantity }, `${problem}. ${this.describe(next)} fits. Switch to that?`, `${problem}. ${this.describe(next)} theek rahega. Badal doon?`);
    }
    return this.say(`${problem}, and I found nothing that fits as it stands. Which dish should I take out?`);
  }

  // ---- Changing the cart ----------------------------------------------------------------------------
  private async edit(): Promise<void> {
    const e = this.p.edit!;
    const cart = await this.cart();
    if (!cart?.items.length) {
      if (e.kind === 'swap') return this.food(parse(e.want ?? this.p.text));
      return this.say('Your cart is empty. Which dish do you want?', 'Cart khali hai. Kaunsi dish chahiye?');
    }
    // "Anything cheaper?" is about the priciest dish and "less spicy" about the hottest, not whichever was added last.
    const wish = e.kind === 'swap' && !e.target.length ? parse(e.want!) : null;
    const most = (n: (i: CartView['items'][number]) => number) => [cart.items.reduce((a, b) => (n(b) >= n(a) ? b : a))];
    const matching = wish?.cheap ? most((i) => i.unit_price) : wish?.lessSpicy ? most((i) => i.spice_level) : e.target.length ? cart.items.filter((i) => e.target.some((w) => i.name.toLowerCase().includes(w))) : cart.items.slice(-1);
    if (!matching.length) return this.say(`I do not see ${e.target.join(' ')} in your cart. It has ${list(cart.items.map((i) => i.name))}. Which one should I change?`);
    if (matching.length > 1) return this.say(`Which one do you mean: ${list(matching.map((i) => i.name)).replace(' and ', ' or ')}?`);
    const item = matching[0]!;

    if (e.kind === 'swap') return this.swap(item, e.want!, cart);
    const quantity = { set: e.quantity!, more: item.quantity + (e.quantity ?? 1), fewer: Math.max(0, item.quantity - (e.quantity ?? 1)), double: item.quantity * 2, remove: 0 }[e.kind];
    const r = await this.t.call('add_to_cart', { dish_id: item.dish_id, quantity, mode: 'set' });
    if (!r.ok) return this.say(r.error.message);
    if (!r.data.items.length) return this.say(`Removed ${item.name}. Your cart is empty now. What would you like instead?`, `${item.name} hata diya. Ab kya chahiye?`);
    return this.preview(quantity === 0 ? `Removed ${item.name}.` : '');
  }

  private async swap(item: CartView['items'][number], want: string, cart: CartView): Promise<void> {
    const w = parse(want);
    const menu = await this.t.call('get_menu', { restaurant_id: cart.restaurant!.id });
    if (!menu.ok) return this.say(menu.error.message);
    const hits = this.menuHits(menu.data, { ...w, lessSpicy: false, quantity: item.quantity });
    const plain = (name: string) => name.replace(/ \(.*/, '');
    // Offer something new: not the same dish in another size, nor (unless named) one already in the cart.
    const taken = w.terms.length ? [plain(item.name)] : cart.items.map((i) => plain(i.name));
    const others = hits.filter((h) => !taken.includes(plain(h.name)));
    const eta = cart.eta_minutes;
    const fits = others.filter((h) => (!w.lessSpicy || h.spice_level < item.spice_level) && (!w.cheap || h.price < item.unit_price) && (!w.fast || h.eta_minutes < eta));
    const next = this.best(fits, w, true);
    if (!next) {
      return this.say(`${cart.restaurant!.name} has nothing ${w.lessSpicy ? 'milder ' : w.cheap ? 'cheaper ' : w.fast ? 'quicker ' : ''}that suits you, so I left ${item.name} in the cart. Should I look at other restaurants?`);
    }
    const added = await this.t.call('add_to_cart', { dish_id: next.id, quantity: item.quantity }); // add first, so a refusal leaves the cart as it was
    if (!added.ok) return this.say(added.error.message);
    await this.t.call('add_to_cart', { dish_id: item.dish_id, quantity: 0, mode: 'set' });
    const why = (d: { price: number; spice_level: number }) => (w.cheap ? `₹${d.price}` : `spice ${d.spice_level}/5`);
    return this.preview(`Swapped ${item.name} (${why({ ...item, price: item.unit_price })}) for ${next.name} (${why(next)}).`);
  }
}

export const answerQuestion = (t: Turn, q: Question) => new Planner(t).answer(q);
