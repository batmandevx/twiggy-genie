import type { CartView } from '../../src/server/domain/cart.ts';
import type { OrderView } from '../../src/server/domain/orders.ts';
import type { ChatMessage, DishOption, GenieEvent, PreviewView } from '../../src/server/agent/types.ts';
import type { browse, getMenu } from '../../src/server/domain/catalog.ts';
import type { User } from '../../src/server/domain/users.ts';

export type { CartView, ChatMessage, DishOption, GenieEvent, OrderView, PreviewView, User };
export type Place = Awaited<ReturnType<typeof browse>>['places'][number];
export type Menu = Awaited<ReturnType<typeof getMenu>>;
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;

export async function api<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new Error('Cannot reach Twiggy. Check your connection and try again.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error?.message ?? `Request failed (${res.status})`), { code: data.error?.code, details: data.error?.details });
  return data;
}

/** Sends one chat message and hands over events as the server streams them. */
export async function chat(message: string, on: (e: GenieEvent) => void): Promise<void> {
  const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message }) }).catch(() => { throw new Error('I could not reach Twiggy, so this message was not sent. Check your connection and try again.'); });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? 'Genie did not answer. Try again.');
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop()!;
    for (const b of blocks) if (b.startsWith('data: ')) on(JSON.parse(b.slice(6)));
  }
}
