import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Genie } from './agent/genie.ts';
import { llmBrain, providersFromEnv } from './agent/llm.ts';
import type { Brain } from './agent/types.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { startSimulator } from './domain/orders.ts';
import { createApp } from './http/app.ts';
import { seed } from './seed.ts';

/** Boots everything. Tests and evals call this with an in-memory database and port 0. */
export async function startServer(opts: { port: number; url?: string; dir?: string; brains?: Brain[]; host?: string }) {
  const db = await openDb({ url: opts.url, dir: opts.dir, fallback: opts.url === undefined && config.production });
  await seed(db);
  const genieOpts = { db, mcpUrl: '', brains: opts.brains ?? providersFromEnv().map(llmBrain) };
  const genie = new Genie(genieOpts);
  let handler: RequestListener = (_req, res) => void res.writeHead(503).end();
  const server = createServer((req, res) => handler(req, res));
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(opts.port, opts.host ?? '0.0.0.0', ok));
  const port = (server.address() as AddressInfo).port;
  genieOpts.mcpUrl = `http://127.0.0.1:${port}/mcp`;
  handler = createApp(db, genie, config.publicUrl || `http://localhost:${port}`); // needs the port when it is picked at random
  const stopSimulator = startSimulator(db);
  return {
    db, port, genie, handler, url: `http://127.0.0.1:${port}`,
    async close() {
      stopSimulator();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      await db.close();
    },
  };
}
