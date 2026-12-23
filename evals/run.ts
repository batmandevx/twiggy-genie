/**
 * End-to-end evals: npm run eval [-- --brain rules|llm] [--only 1,5,X2] [--heldout 1|2] [--url https://...] [--delay 4000]
 * Every case is a fresh user from POST /api/eval/token who chats with Genie over HTTP and then says yes.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { llmBrain, providersFromEnv } from '../src/server/agent/llm.ts';
import '../src/server/config.ts';
import { startServer } from '../src/server/server.ts';
import { dishExists, grade, restaurants, type Case, type Turn } from './grade.ts';

const { values: opt } = parseArgs({ options: { brain: { type: 'string' }, only: { type: 'string' }, url: { type: 'string' }, delay: { type: 'string', default: '0' }, heldout: { type: 'string' }, verbose: { type: 'boolean', short: 'v' } } });
const read = (f: string) => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')) as Case[];
const given = read('../data/intents.json');
const extra = read('./extra.json');
const only = opt.only?.split(',');
const cases = (opt.heldout ? read(`./heldout-${opt.heldout}.json`) : [...given, ...extra]).filter((c) => !only || only.includes(String(c.id)));

const providers = providersFromEnv();
const useLlm = opt.brain ? opt.brain === 'llm' : providers.length > 0;
if (useLlm && !providers.length && !opt.url) throw new Error('No LLM key found. Set GEMINI_API_KEY (or GROQ_API_KEY) in .env, or run with --brain rules.');
// Only the first provider: failover would mix two models in one score.
const local = opt.url ? null : await startServer({ port: 0, url: '', dir: '', host: '127.0.0.1', brains: useLlm ? [llmBrain(providers[0]!)] : [] });
const base = opt.url?.replace(/\/$/, '') ?? local!.url;

async function chat(token: string, message: string): Promise<Turn> {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const res = await fetch(`${base}/api/chat`, { method: 'POST', headers, body: JSON.stringify({ message }) });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const events = (await res.text()).split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
  const err = events.find((e) => e.type === 'error');
  if (err) throw new Error(err.message);
  let reply = '';
  for (const e of events) if (e.type === 'text') reply += e.delta; else if (e.type === 'replace_text') reply = e.text;
  const stats = events.find((e) => e.type === 'done').stats;
  const placed = events.filter((e) => e.type === 'tool_end' && /^Placed/.test(e.summary)).length > 0;
  const cart = await (await fetch(`${base}/api/cart`, { headers })).json();
  return {
    user: message, reply: reply.trim(), cart: cart.items.map((i: any) => ({ dish_id: i.dish_id, quantity: i.quantity })),
    preview: !!events.filter((e) => e.type === 'preview').at(-1)?.preview, tool_names: events.filter((e) => e.type === 'tool_start').map((e) => e.name),
    tool_calls: stats.tool_calls, ms: stats.ms, cost: stats.cost_usd, tokens: stats.tokens_in + stats.tokens_out, brain: stats.brain,
    order: placed ? events.filter((e) => e.type === 'order').at(-1)?.order : null,
  };
}

interface Row { id: number | string; name: string; pass: boolean; failures: string[]; violations: string[]; tool_calls: number; ms: number[]; llm_ms: number[]; tokens: number; cost_usd: number; transcript: { user: string; genie: string; tools: string[] }[] }
const rows: Row[] = [];
for (const c of cases) {
  const res = await fetch(`${base}/api/eval/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c.profile) });
  const { token } = (await res.json()) as { token: string };
  const talk: Turn[] = [], confirm: Turn[] = [];
  let error = '';
  try {
    for (const text of c.turns ?? [c.text!]) {
      talk.push(await chat(token, text.replace(/CLOSED:(R\d+)/, (_, id) => restaurants.get(id).name)));
      if (Number(opt.delay)) await new Promise((r) => setTimeout(r, Number(opt.delay)));
    }
    // Some intents name a dish nobody in that city sells (biryani in Pune). The simulated user accepts the substitute Genie offers.
    if (!talk.at(-1)!.preview && !dishExists(c)) talk.push(await chat(token, 'yes'));
    // Say yes while there is a preview to say yes to, at most twice.
    while (confirm.length < 2 && (confirm.at(-1) ?? talk.at(-1)!).preview) confirm.push(await chat(token, 'yes'));
  } catch (e: any) { error = e.message; }
  const { orders } = (await (await fetch(`${base}/api/orders`, { headers: { Authorization: `Bearer ${token}` } })).json()) as any;
  const g = talk.length ? grade(c, { talk, confirm, orders }) : { failures: [], violations: [] };
  if (error) g.failures.push(`error: ${error}`);
  const turns = [...talk, ...confirm];
  const planned = turns.filter((t) => t.brain !== 'code');
  if (useLlm && planned.some((t) => t.brain === 'rules')) g.failures.push('the LLM call failed and the rules planner answered');
  rows.push({ id: c.id, name: c.name ?? c.text!, pass: !g.failures.length && !g.violations.length, ...g, tool_calls: turns.reduce((n, t) => n + t.tool_calls, 0),
    ms: turns.map((t) => t.ms), llm_ms: planned.map((t) => t.ms), tokens: turns.reduce((n, t) => n + t.tokens, 0), cost_usd: turns.reduce((n, t) => n + t.cost, 0),
    transcript: turns.map((t) => ({ user: t.user, genie: t.reply, tools: t.tool_names })) });
  const r = rows.at(-1)!;
  console.log(`${r.pass ? 'pass' : 'FAIL'}  ${String(c.id).padEnd(4)} ${String(r.name).slice(0, 60)}${r.pass ? '' : `  <- ${[...r.violations, ...r.failures].join('; ')}`}`);
  if (opt.verbose || !r.pass) for (const t of r.transcript) console.log(`        user: ${t.user}\n        genie: ${t.genie}`);
}

const brain = opt.url ? `remote ${base}` : useLlm ? `${providers[0]!.name}:${providers[0]!.model}` : 'rules';
const pct = (xs: number[], q: number) => (xs.length ? xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))]! : 0);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const part = (rs: typeof rows) => `${rs.filter((r) => r.pass).length}/${rs.length}`;
const ms = rows.flatMap((r) => r.ms);
const summary = {
  brain, date: new Date().toISOString().slice(0, 10),
  dataset_intents: part(rows.filter((r) => typeof r.id === 'number')), extra_cases: part(rows.filter((r) => typeof r.id === 'string')),
  constraint_violations: rows.reduce((n, r) => n + r.violations.length, 0), avg_tool_calls_per_task: +avg(rows.map((r) => r.tool_calls)).toFixed(1),
  latency_ms_per_turn: { p50: pct(ms, 0.5), p95: pct(ms, 0.95) }, avg_tokens_per_task: Math.round(avg(rows.map((r) => r.tokens))), avg_cost_usd_per_task: +avg(rows.map((r) => r.cost_usd)).toFixed(6),
};
console.log('\n', summary);
if (!only) {
  const dir = new URL('./results/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  const file = brain.replace(/[^a-z0-9.]+/gi, '-').slice(0, 60) + (opt.heldout ? `-heldout-${opt.heldout}` : '');
  writeFileSync(new URL(`${file}.json`, dir), JSON.stringify({ summary, rows }, null, 1));
  console.log(`Saved evals/results/${file}.json`);
}
await local?.close();
process.exit(rows.every((r) => r.pass) ? 0 : 1);
