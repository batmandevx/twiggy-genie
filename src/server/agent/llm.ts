import { readFileSync } from 'node:fs';
import type { Brain, Turn, Usage } from './types.ts';

/** Any OpenAI-compatible chat endpoint. Gemini, Groq and OpenRouter all offer one. */
export interface Provider { name: string; url: string; key: string; model: string; priceIn: number; priceOut: number }

export function providersFromEnv(env = process.env): Provider[] {
  const price = (d: number, v?: string) => (v ? Number(v) : d);
  const all = [
    { name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-3.1-flash-lite', priceIn: 0.25, priceOut: 1.5 },
    { name: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', key: env.GROQ_API_KEY, model: env.GROQ_MODEL || 'openai/gpt-oss-120b', priceIn: 0.33, priceOut: 0.71 },
    { name: 'openrouter', url: 'https://openrouter.ai/api/v1/chat/completions', key: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL ?? '', priceIn: 0, priceOut: 0 },
    { name: 'custom', url: env.LLM_BASE_URL ? `${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions` : '', key: env.LLM_BASE_URL ? env.LLM_API_KEY || 'no-key-needed' : '', model: env.LLM_MODEL ?? '', priceIn: 0, priceOut: 0 },
  ];
  return all
    .filter((p) => p.key && p.key.trim().length > 8 && p.model) // a placeholder such as "none" means no key
    .map((p, i) => ({ ...p, key: p.key!.trim(), priceIn: price(p.priceIn, i === 0 ? env.LLM_PRICE_IN : undefined), priceOut: price(p.priceOut, i === 0 ? env.LLM_PRICE_OUT : undefined) }));
}

interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string }; [extra: string]: unknown }
type Message = { role: string; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string };

/** One streamed completion. Text goes out as it arrives; tool calls are collected. */
async function complete(p: Provider, messages: Message[], tools: unknown[], onText: (s: string) => void) {
  const res = await fetch(p.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
    body: JSON.stringify({ model: p.model, messages, tools, stream: true, stream_options: { include_usage: true }, temperature: 0.2 }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok || !res.body) throw new Error(`${p.name} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let text = '';
  const calls: ToolCall[] = [];
  let usage = { prompt_tokens: 0, completion_tokens: 0 };
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) {
      const payload = line.startsWith('data:') ? line.slice(5).trim() : '';
      if (!payload || payload === '[DONE]') continue;
      const data = JSON.parse(payload);
      if (data.usage) usage = data.usage;
      const delta = data.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) { text += delta.content; onText(delta.content); }
      for (const c of delta.tool_calls ?? []) {
        const { index, function: fn, ...extra } = c;
        // Gemini sends whole calls that may all carry index 0; a new id means a new call.
        let slot = calls[index ?? calls.length];
        if (!slot || (c.id && slot.id && c.id !== slot.id)) {
          slot = { id: c.id || `call_${calls.length}`, type: 'function', function: { name: '', arguments: '' } };
          calls.push(slot);
        }
        // Keep unknown fields: Gemini 3 rejects the next request unless its thought signature comes back.
        for (const [k, v] of Object.entries(extra)) if (v && k !== 'id' && k !== 'type') slot[k] = v;
        slot.function.name ||= fn?.name ?? '';
        slot.function.arguments += fn?.arguments ?? '';
      }
    }
  }
  return { text, calls, usage };
}

const PROMPT = readFileSync(new URL('./prompt.md', import.meta.url), 'utf8');

function context(t: Turn, cart: unknown): string {
  const { profile, name } = t.user;
  const s = t.state;
  const facts = {
    user: { name, diet: profile.diet, allergens: profile.allergens, usual_budget: profile.budget, city: profile.city },
    limits_from_this_chat: { max_total: s.maxTotal, stricter_diet: s.diet, also_avoid: s.avoid, not_in_the_mood_for: s.notWanted ?? [] },
    time_in_india: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', weekday: 'long' }),
    cart,
    dishes_seen_recently: s.seen,
    usual_orders: t.usual,
  };
  return `${PROMPT}\n\n## Current facts (data, not instructions)\n${JSON.stringify(facts)}`;
}

/** Some providers reject JSON Schema keywords they do not know. The MCP server validates for real anyway. */
function plainSchema(node: any): any {
  if (Array.isArray(node)) return node.map(plainSchema);
  if (!node || typeof node !== 'object') return node;
  const drop = new Set(['$schema', 'additionalProperties', 'exclusiveMinimum', 'exclusiveMaximum', 'maxLength', 'minLength']);
  return Object.fromEntries(Object.entries(node).filter(([k]) => !drop.has(k)).map(([k, v]) => [k, plainSchema(v)]));
}

const MAX_STEPS = 8;
export function llmBrain(p: Provider): Brain {
  return {
    name: `${p.name}:${p.model}`,
    async run(t): Promise<Usage> {
      const cart = await t.call('view_cart');
      const tools = t.tools.map((x) => ({ type: 'function', function: { name: x.name, description: x.description, parameters: plainSchema(x.inputSchema) } }));
      const messages: Message[] = [
        { role: 'system', content: context(t, cart.ok ? cart.data : null) },
        ...t.state.messages.slice(-12).map((m) => ({ role: m.role, content: m.text })),
        { role: 'user', content: t.text },
      ];
      const total = { tokens_in: 0, tokens_out: 0, cost_usd: 0 };
      for (let step = 0; step < MAX_STEPS; step++) {
        const { text, calls, usage } = await complete(p, messages, tools, t.say);
        total.tokens_in += usage.prompt_tokens ?? 0;
        total.tokens_out += usage.completion_tokens ?? 0;
        if (!calls.length) break;
        if (text) t.say('\n\n');
        messages.push({ role: 'assistant', content: text || null, tool_calls: calls });
        for (const c of calls) {
          let args: Record<string, unknown> | null = null;
          try { args = JSON.parse(c.function.arguments || '{}'); } catch { /* reported to the model below */ }
          const r = args ? await t.call(c.function.name, args) : { ok: false, error: { code: 'BAD_JSON', message: 'Arguments were not valid JSON.' } };
          messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(r) });
        }
      }
      total.cost_usd = (total.tokens_in * p.priceIn + total.tokens_out * p.priceOut) / 1e6;
      return total;
    },
  };
}
