import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
// @ts-expect-error — plain ESM module shared with the production server
import { createApi } from './server/api.mjs';

const port = Number(process.env.PORT ?? 3450);
const host = process.env.HOST ?? '0.0.0.0';

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'cast-api',
      configureServer(server) {
        const api = createApi({ dataDir: process.env.DATA_DIR });
        server.middlewares.use((req, res, next) => {
          api(req, res).then((handled: boolean) => { if (!handled) next(); }, next);
        });
      },
    },
  ],
  server: { host, port, strictPort: true },
  preview: { host, port, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
