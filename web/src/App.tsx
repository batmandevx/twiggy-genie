import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, chat, type CartView, type ChatMessage, type DishOption, type OrderView, type PreviewView, type User } from './api.ts';
import { Auth } from './Auth.tsx';
import { Browse } from './Browse.tsx';
import { Connect } from './Connect.tsx';
import { Credits } from './Credits.tsx';
import { DishArt } from './DishArt.tsx';
import { Guest } from './Guest.tsx';
import { Options } from './Options.tsx';
import { stageLabel, Ticket } from './Ticket.tsx';
import { speak, useDictation } from './voice.ts';

export function App() {
  if (location.pathname === '/photos') return <Credits />;
  const guest = location.pathname.match(/^\/g\/([\w-]+)$/)?.[1];
  return guest ? <Guest token={guest} /> : <SignedIn />;
}

function SignedIn() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => { api('/me').then((r) => setUser(r.user)).catch(() => setUser(null)); }, []);
  if (user === undefined) return null;
  const request = location.pathname === '/connect' ? new URLSearchParams(location.search).get('request') : null;
  if (user && request) return <Connect request={request} user={user} />;
  return user ? <Home key={user.id} user={user} setUser={setUser} /> : <Auth onUser={setUser} />;
}

interface Step { id: string; name: string; ok?: boolean; summary?: string; ms?: number }
const Settings = lazy(() => import('./Settings.tsx').then((m) => ({ default: m.Settings })));
/** Focus the message box on load only where that does not throw a keyboard over half the screen. */
const HAS_KEYBOARD = matchMedia('(hover: hover) and (pointer: fine)').matches;

interface Item { id: number; role: 'user' | 'assistant' | 'status'; text: string; steps?: Step[]; live?: boolean; options?: DishOption[]; order?: string; retry?: string }

const VERBS: Record<string, string> = {
  search_restaurants: 'Searched', get_menu: 'Read the menu', add_to_cart: 'Updated the cart', view_cart: 'Checked the cart',
  preview_order: 'Prepared the order', place_order: 'Ordered', track_order: 'Checked your order', cancel_order: 'Cancelled',
};

const DOING: Record<string, string> = {
  search_restaurants: 'Looking for dishes that suit you', get_menu: 'Reading the menu', add_to_cart: 'Updating your cart', view_cart: 'Checking your cart',
  preview_order: 'Checking diet, allergies and price', place_order: 'Placing your order', track_order: 'Finding your order', cancel_order: 'Cancelling',
};

/** A dish each allergy rules out, so people can watch Genie refuse it. */
const TRAPS: Record<string, string> = { peanut: 'Bhel puri', tree_nut: 'Veg dum biryani', dairy: 'Kadai paneer', gluten: 'Pani puri', soy: 'Veg manchurian', egg: 'Egg fried rice', shellfish: 'Prawn curry' };

/** Ideas that fit the hour in India. */
function ideas(usual: { name: string; restaurant: string }[], hour = Number(new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit' }))): string[] {
  const now =
    hour < 11 ? ['Idli sambar for breakfast', 'Something light under ₹300', 'Masala dosa for two']
    : hour < 16 ? ['Something spicy under ₹300 in 30 minutes', 'A light lunch', 'Kuch accha North Indian']
    : hour < 19 ? ['Chaat for an evening snack', 'Pav bhaji under ₹200', 'Kuch meetha']
    : ['Something spicy for two', 'Kuch teekha 300 ke andar', 'A dessert under ₹150'];
  return usual[0] ? [`My usual from ${usual[0].restaurant}`, ...now] : now;
}

const Steam = () => <svg className="steam" viewBox="0 0 60 80" aria-hidden="true">{[14, 30, 46].map((x) => <path key={x} d={`M${x} 76c-9-12 9-20 0-34s9-20 0-34`} />)}</svg>;

function Steps({ steps, live }: { steps: Step[]; live?: boolean }) {
  if (!steps.length) return null;
  const rows = steps.map((s) => (
    <li key={s.id} className={s.ok === undefined ? 'running' : s.ok ? '' : 'failed'}>
      <b>{s.ok === false ? 'Refused' : VERBS[s.name] ?? s.name}</b> {s.summary}<code title={`MCP tool, ${s.ms ?? 0} ms`}>{s.name}</code>
    </li>
  ));
  if (live) {
    const now = steps.findLast((s) => s.ok === undefined) ?? steps.at(-1)!;
    return <p className="doing" key={now.name}><i aria-hidden="true" />{DOING[now.name] ?? 'Working'}…</p>;
  }
  return <details className="steps-box"><summary>{steps.length === 1 ? '1 step' : `${steps.length} steps`}</summary><ul className="steps">{rows}</ul></details>;
}

function Home({ user, setUser }: { user: User; setUser: (u: User | null) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [cart, setCart] = useState<CartView | null>(null);
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [second, setSecond] = useState(false);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [usual, setUsual] = useState<{ name: string; restaurant: string }[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [aloud, setAloud] = useState(false);
  const [group, setGroup] = useState<{ token: string } | null>(null);
  const [addedBy, setAddedBy] = useState<Record<string, string[]>>({});
  const [settings, setSettings] = useState(false);
  const [view, setView] = useState<'browse' | 'chat'>('browse');
  const nextId = useRef(1);
  const log = useRef<HTMLDivElement>(null);
  const lastStatus = useRef('');

  useEffect(() => {
    api<{ messages: ChatMessage[] }>('/chat').then((r) => { if (r.messages.length) setView('chat'); setItems(r.messages.map((m) => ({ id: nextId.current++, role: m.role, text: m.text, steps: m.trace?.map((t, i) => ({ id: String(i), ...t })) }))); }).catch(() => {});
    api('/cart').then(setCart).catch(() => {});
    api('/group').then((r) => { setGroup(r.group); setAddedBy(r.added_by); }).catch(() => {});
    api('/orders/usual').then((r) => setUsual(r.dishes)).catch(() => {});
    api('/orders').then((r) => { const o = r.orders[0]; if (o && !['DELIVERED', 'CANCELLED'].includes(o.status)) { lastStatus.current = o.status; setOrder(o); } }).catch(() => {});
  }, []);
  useEffect(() => { if (view === 'chat') log.current?.scrollTo({ top: log.current.scrollHeight }); }, [items, view]);

  // While a group link is open, friends can change the cart at any time. If they do, the preview on screen is out of date.
  const shown = useRef('');
  shown.current = JSON.stringify(cart?.items.map((i) => [i.dish_id, i.quantity]) ?? []);
  useEffect(() => {
    if (!group) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      api('/group').then((r) => {
        setGroup(r.group);
        setAddedBy(r.added_by);
        const now = JSON.stringify(r.cart.items.map((i: any) => [i.dish_id, i.quantity]));
        if (now !== shown.current) { setCart(r.cart); setPreview(null); }
      }).catch(() => {});
    }, 4000);
    return () => clearInterval(t);
  }, [group?.token]);
  const share = () => api('/group', 'POST').then((r) => setGroup(r.group)).catch((e) => setItems((xs) => [...xs, { id: nextId.current++, role: 'status', text: e.message }]));
  const unshare = () => api('/group', 'DELETE').then(() => setGroup(null)).catch(() => {});

  // Order status is pushed by the server and written into the chat as it changes.
  const liveId = order && !['DELIVERED', 'CANCELLED'].includes(order.status) ? order.order_id : null;
  useEffect(() => {
    if (!liveId) return;
    const source = new EventSource(`/api/orders/${liveId}/stream`);
    source.onmessage = (e) => {
      const o: OrderView = JSON.parse(e.data);
      setOrder(o);
      if (o.status !== lastStatus.current) {
        lastStatus.current = o.status;
        if (o.status !== 'PLACED') setItems((xs) => {
          // One line per order that changes in place, moved to the end so it is always the latest news.
          const text = `${o.restaurant.name}: ${stageLabel(o.status).toLowerCase()}${o.eta_minutes ? `, ${o.eta_minutes} min to go` : ''}`;
          return [...xs.filter((x) => x.order !== o.order_id), { id: nextId.current++, role: 'status', text, order: o.order_id }];
        });
      }
      if (o.status === 'DELIVERED' || o.status === 'CANCELLED') source.close();
    };
    return () => source.close();
  }, [liveId]);

  const send = useCallback(async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setBusy(true);
    setView('chat');
    setDraft('');
    const id = nextId.current++;
    const reply = nextId.current++;
    const patch = (f: (i: Item) => Item) => setItems((xs) => xs.map((x) => (x.id === reply ? f(x) : x)));
    setItems((xs) => [...xs, { id, role: 'user', text }, { id: reply, role: 'assistant', text: '', steps: [], live: true }]);
    let full = '';
    try {
      await chat(text, (e) => {
        switch (e.type) {
          case 'tool_start': return patch((i) => ({ ...i, steps: [...i.steps!, { id: e.id, name: e.name }] }));
          case 'tool_end': return patch((i) => ({ ...i, steps: i.steps!.map((s) => (s.id === e.id ? { ...s, ok: e.ok, summary: e.summary, ms: e.ms } : s)) }));
          case 'text': full += e.delta; return patch((i) => ({ ...i, text: full }));
          case 'replace_text': full = e.text; return patch((i) => ({ ...i, text: full }));
          case 'options': return patch((i) => ({ ...i, options: e.options }));
          case 'cart': return setCart(e.cart);
          case 'preview': setSecond(!!e.second); return setPreview(e.preview);
          case 'order': if (e.order.status === 'PLACED') setGroup(null); lastStatus.current = e.order.status; return setOrder(e.order);
          case 'error': full = e.message; return patch((i) => ({ ...i, text: full }));
        }
      });
      if (aloud) speak(full);
    } catch (e: any) {
      patch((i) => ({ ...i, text: e.message, retry: text }));
    } finally {
      patch((i) => ({ ...i, live: false }));
      setBusy(false);
    }
  }, [busy, aloud]);

  const mic = useDictation((text, final) => { setDraft(text); if (final) void send(text); });
  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };
  const setQuantity = async (dish_id: string, quantity: number) => {
    setPreview(null);
    await api('/cart/items', 'POST', { dish_id, quantity, mode: 'set' }).then(setCart).catch((e) => setItems((xs) => [...xs, { id: nextId.current++, role: 'status', text: e.message }]));
  };
  const cancel = () => order && api(`/orders/${order.order_id}/cancel`, 'POST').then((o) => { lastStatus.current = o.status; setOrder(o); }).catch((e) => setItems((xs) => [...xs, { id: nextId.current++, role: 'status', text: e.message }]));
  // Puts the same dishes back and asks for a preview. The server checks every rule again, as for any order.
  const again = async () => {
    try {
      for (const i of order!.items) setCart(await api('/cart/items', 'POST', { dish_id: i.dish_id, quantity: i.quantity, mode: 'set' }));
      await send('Checkout');
    } catch (e: any) { setItems((xs) => [...xs, { id: nextId.current++, role: 'status', text: e.message }]); }
  };
  const newChat = async () => { await api('/chat', 'DELETE').catch(() => {}); setItems([]); setPreview(null); setView('browse'); };
  const trap = user.profile.allergens.find((a) => TRAPS[a]);
  const rules = [{ veg: 'Veg', jain: 'Jain', eggetarian: 'Veg + egg', nonveg: 'Non-veg' }[user.profile.diet], ...user.profile.allergens.map((a) => `no ${a.replace('_', ' ')}`)].join(', ');

  // One-tap answers. They send ordinary text, so every rule applies as if it were typed.
  const last = items.at(-1);
  const replies = busy || view === 'browse' || !items.length ? []
    : preview ? (second ? [] : [...(cart?.items.length === 1 && cart.items[0]!.quantity === 1 ? ['Make it two'] : []), 'Anything cheaper?', ...(cart?.items.some((i) => i.spice_level > 1) ? ['Something less spicy'] : [])])
    : last?.role === 'assistant' && /(want (it|that)|should i empty)[^?]*\?$/i.test(last.text) ? ['Haan', 'No, something else']
    : liveId ? ['Where is my order?'] : [];

  return (
    <div className="app">
      <header className="top">
        <p className="logo" translate="no">twiggy</p>
        <button className="profile-line" onClick={() => setSettings(true)}><b>{rules}</b><span className="where">{user.profile.address_line}</span></button>
        <nav>
          {items.length > 0 && <button className="link" onClick={newChat} disabled={busy}>New chat</button>}
          <button className="link wide-only" onClick={() => setSettings(true)}>Profile and keys</button>
          <button className="link" onClick={() => api('/auth/logout', 'POST').finally(() => setUser(null))}>Log out</button>
        </nav>
      </header>

      <main className={`chat ${view === 'browse' ? 'browsing' : ''}`}>
        {items.length > 0 && (
          <div className="views">
            <button aria-pressed={view === 'chat'} onClick={() => setView('chat')}>Chat with Genie</button>
            <button aria-pressed={view === 'browse'} onClick={() => setView('browse')}>Browse restaurants</button>
          </div>
        )}
        {view === 'browse' ? (
          <Browse key={JSON.stringify(user.profile)} cart={cart} busy={busy} onCart={(c) => { setCart(c); setPreview(null); }} onSay={send}>
            <div className="hello">
              <h1>What do you feel like eating?</h1>
              <p>Tell Genie below in English or Hinglish, or pick something here. Everything you can add already fits your diet and allergies.</p>
              <div className="board">
                {ideas(usual).slice(0, 3).map((s, n) => <button key={s} className={n ? 'idea' : 'idea idea-main'} onClick={() => send(s)}><span>{s}</span><DishArt name={s} size={n ? 72 : 240} />{!n && !/meetha|dessert|chaat/i.test(s) && <Steam />}</button>)}
                {trap && (
                  <button className="dare" onClick={() => send(TRAPS[trap]!)}>
                    <span className="dare-plate"><DishArt name={TRAPS[trap]!} size={84} /></span>
                    <span><b>Try to get {TRAPS[trap]!.toLowerCase()} past Genie</b><small>It contains {trap.replace('_', ' ')}, and your profile says to avoid it.</small></span>
                  </button>
                )}
              </div>
            </div>
          </Browse>
        ) : <div className="log" ref={log} role="log" aria-live="polite">
          {items.map((i) => i.role === 'status'
            ? <p key={i.id} className="status-line">{i.text}</p>
            : (
              <div key={i.id} className={`msg ${i.role === 'user' ? 'msg-mine' : ''}`}>
                {i.steps && <Steps steps={i.steps} live={i.live} />}
                {i.text ? <p className={`bubble ${i.role === 'user' ? 'mine' : ''}`}>{i.text}</p> : i.live && !i.steps?.length && <p className="doing"><i aria-hidden="true" />Reading your message…</p>}
                {i.retry && i.id === last?.id && !busy && <button className="btn" onClick={() => { setItems((xs) => xs.slice(0, -2)); void send(i.retry!); }}>Try again</button>}
                {i.options && i.id === last?.id && !busy && <Options options={i.options} onPick={(o) => send(`${cart?.items.length === 1 && cart.items[0]!.quantity > 1 ? `${cart.items[0]!.quantity} ` : ''}${o.name} from ${o.restaurant} instead`)} />}
              </div>
            ))}
        </div>}
        {replies.length > 0 && <div className="replies" aria-label="Quick replies">{replies.map((r) => <button key={r} onClick={() => send(r)}>{r}</button>)}</div>}
        <form className="composer" onSubmit={submit}>
          {mic.error && <p className="error" role="alert">{mic.error}</p>}
          <div className="bar">
            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder={mic.listening ? 'Listening' : view === 'browse' ? 'Or tell Genie your craving' : 'A masala dosa for two'} aria-label="Message Genie" autoFocus={HAS_KEYBOARD} name="message" autoComplete="off" enterKeyHint="send" />
            {mic.supported && (
              <button type="button" className={`icon ${mic.listening ? 'icon-on' : ''}`} aria-pressed={mic.listening} aria-label={mic.listening ? 'Stop listening' : 'Speak'} title={mic.listening ? 'Stop listening' : 'Speak'} onClick={mic.toggle}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></svg>
              </button>
            )}
            <button className="icon icon-send" disabled={busy || !draft.trim()} aria-label="Send" title="Send">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            </button>
          </div>
          {'speechSynthesis' in window && <label className="aloud"><input type="checkbox" checked={aloud} onChange={(e) => { setAloud(e.target.checked); if (!e.target.checked) speechSynthesis.cancel(); }} /> Read replies aloud</label>}
        </form>
      </main>

      <Ticket cart={cart} preview={preview} second={second} order={order} busy={busy} addedBy={addedBy} groupLink={group && `${location.origin}/g/${group.token}`} onShare={share} onUnshare={unshare} onQuantity={setQuantity} onSay={send} onCancel={cancel} onAgain={again} />
      {settings && <Suspense><Settings user={user} onUser={(u) => { setUser(u); setPreview(null); api('/cart').then(setCart).catch(() => {}); }} onClose={() => setSettings(false)} /></Suspense>}
    </div>
  );
}
