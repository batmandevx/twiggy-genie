import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { ToolResult } from './types.ts';

/** Genie is an ordinary MCP client: it reaches Twiggy over HTTP with the user's token, like Claude or Cursor would. */
export async function connectMcp(url: string, token: string) {
  const client = new Client({ name: 'genie', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  return {
    tools: async () => (await client.listTools()).tools,
    async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
      const r = await client.callTool({ name, arguments: args });
      const text = (r.content as { type: string; text?: string }[])[0]?.text ?? '';
      if (!r.isError) return { ok: true, data: r.structuredContent ?? JSON.parse(text) };
      try {
        return { ok: false, error: JSON.parse(text).error };
      } catch {
        return { ok: false, error: { code: 'BAD_INPUT', message: text.slice(0, 500) } }; // schema errors are plain text
      }
    },
    close: () => client.close(),
  };
}
export type McpSession = Awaited<ReturnType<typeof connectMcp>>;
