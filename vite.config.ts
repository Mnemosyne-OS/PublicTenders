import { defineConfig, type Plugin, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { cleanFilters, countTed, searchTed } from '../infinity-edition/src/main/tenders/tedSearch';

/**
 * DEV ONLY: `/__ted/tedCounts` and `/__ted/tedSearch` run the HOST's own TED
 * module (doc 254 lot 1), so the European screens can be proven in a plain
 * browser. In the shell the cartridge goes through `tenders.*`; a build has no
 * relay (`configureServer` exists only for `vite` dev).
 */
function devTedRelay(): Plugin {
  return {
    name: 'tenders-dev-ted-relay',
    configureServer(server) {
      server.middlewares.use('/__ted', (req, res) => {
        let raw = '';
        req.on('data', (chunk: Buffer) => { raw += chunk.toString('utf8'); });
        req.on('end', async () => {
          const reply = (body: unknown) => {
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(body));
          };
          try {
            const p = JSON.parse(raw || '{}') as Record<string, unknown>;
            const filters = cleanFilters(p.filters);
            if (req.url === '/tedCounts') {
              const keys = Array.isArray(p.keys) ? p.keys.filter((k): k is string => typeof k === 'string') : [];
              return reply({ success: true, data: { counts: await countTed(keys, filters), checkedAt: new Date().toISOString() } });
            }
            if (req.url === '/tedSearch') {
              const data = await searchTed({
                country: typeof p.country === 'string' ? p.country : undefined,
                region: typeof p.region === 'string' ? p.region : undefined,
                filters, page: typeof p.page === 'number' ? p.page : 1, lang: typeof p.lang === 'string' ? p.lang : 'en',
              });
              return reply({ success: true, data });
            }
            reply({ success: false, error: 'UNKNOWN_ACTION' });
          } catch (err) {
            console.warn('[tenders ted relay]', err instanceof Error ? err.message : err);
            reply({ success: false, error: err instanceof Error ? err.message : 'NETWORK' });
          }
        });
      });
    },
  };
}

// Standard cartridge configuration (copied from ProspectionCRM). The BOAMP
// opens CORS, the iframe calls it directly; TED goes through the host.
// The port is registered in apps/dev-ports.json; `pnpm check:ports` enforces it.
export default defineConfig({
  plugins: [react(), devTedRelay()],
  base: './', // Vital for the mnemo-plugin:// protocol
  server: {
    host: '127.0.0.1',
    port: 5259,
    strictPort: true,
    cors: true
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true
  },
  // Both extensions on purpose: a .test.tsx collected by nobody keeps a suite
  // green while never running it (see the boilerplate's notes).
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}']
  }
} as UserConfig & { test: Record<string, unknown> });
