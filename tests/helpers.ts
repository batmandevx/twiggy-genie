import { connectMcp } from '../src/server/agent/mcpClient.ts';
import { startServer } from '../src/server/server.ts';
import type { Brain } from '../src/server/agent/types.ts';

export type App = Awaited<ReturnType<typeof startServer>>;
export const boot = (brains: Brain[] = []) => startServer({ port: 0, url: process.env.TEST_DATABASE_URL ?? '', dir: '', host: '127.0.0.1', brains });

export async function evalUser(app: App, profile: Record<string, unknown> = {}) {
  const res = await fetch(`${app.url}/api/eval/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...profile }),
  });
  const { token, user_id } = (await res.json()) as any;
  const mcp = await connectMcp(`${app.url}/mcp`, token);
  const call = async (name: string, args = {}) => {
    const r = await mcp.call(name, args);
    return r.ok ? r.data : { error: r.error };
  };
  const chat = async (message: string) => {
    const r = await fetch(`${app.url}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ message }) });
    const raw = await r.text();
    const events = raw.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
    let reply = '';
    for (const e of events) if (e.type === 'text') reply += e.delta; else if (e.type === 'replace_text') reply = e.text;
    return { reply, events, raw, tools: events.filter((e) => e.type === 'tool_start').map((e) => e.name as string) };
  };
  const orders = async () => ((await (await fetch(`${app.url}/api/orders`, { headers: { Authorization: `Bearer ${token}` } })).json()) as any).orders as any[];
  return { token, userId: user_id as string, mcp, call, chat, orders };
}
