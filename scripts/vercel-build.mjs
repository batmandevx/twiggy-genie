// Produces .vercel/output (Vercel's Build Output API): the web app as static files and the server as one function.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { build as vite } from 'vite';

const out = '.vercel/output';
const fn = `${out}/functions/server.func`;
rmSync(out, { recursive: true, force: true });
await vite();
cpSync('dist', `${out}/static`, { recursive: true });

await build({
  entryPoints: ['src/server/vercel.ts'], outfile: `${fn}/index.mjs`, bundle: true, platform: 'node', format: 'esm', target: 'node22',
  external: ['@electric-sql/pglite', 'pg-native'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
// Files the server reads at run time sit next to the bundle.
const js = readFileSync(`${fn}/index.mjs`, 'utf8').replaceAll('../../data/', './data/');
writeFileSync(`${fn}/index.mjs`, js);
cpSync('src/server/schema.sql', `${fn}/schema.sql`);
cpSync('src/server/agent/prompt.md', `${fn}/prompt.md`);
mkdirSync(`${fn}/data`);
for (const f of ['restaurants.json', 'dishes.json']) cpSync(`data/${f}`, `${fn}/data/${f}`);

writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 60, memory: 1024, regions: ['sin1'] }));
writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { handle: 'filesystem' },
    { src: '^/(api|mcp|healthz|authorize|token|register|revoke|\\.well-known)(/.*)?$', dest: '/server' },
    { src: '/.*', dest: '/index.html' },
  ],
}));
console.log('Vercel output ready');
