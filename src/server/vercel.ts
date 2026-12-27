import type { IncomingMessage, ServerResponse } from 'node:http';
import { startServer } from './server.ts';

/**
 * Vercel entry point. The same server as everywhere else boots inside the function on a private port, so Genie can
 * still reach /mcp over HTTP, and public requests are handed to the same Express app. Nothing important lives in
 * memory: carts, confirmations, chats and order status are all in Postgres.
 */
let booting: ReturnType<typeof startServer> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    booting ??= startServer({ port: 0, host: '127.0.0.1' });
    const { handler: app } = await booting;
    app(req, res as any);
  } catch (e: any) {
    booting = null; // try again on the next request
    console.error('boot failed:', e.message);
    res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":{"code":"STARTING","message":"Twiggy is starting. Try again in a moment."}}');
  }
}
