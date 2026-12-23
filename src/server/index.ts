import { config } from './config.ts';
import { startServer } from './server.ts';

const s = await startServer({ port: config.port });
console.log(`Twiggy is on http://localhost:${s.port}  MCP at /mcp  Genie brain: ${s.genie.brainName}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void s.close().then(() => process.exit(0)));
