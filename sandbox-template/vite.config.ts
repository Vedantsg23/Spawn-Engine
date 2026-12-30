import { defineConfig } from 'vite';

// SpawnEngine sets SPAWN_SANDBOX=1 when it starts this server inside a Daytona
// sandbox. There the page is served through an HTTPS proxy on a generated
// hostname, so the HMR socket has to dial back through port 443.
const inSandbox = process.env.SPAWN_SANDBOX === '1';

export default defineConfig({
  server: {
    host: inSandbox ? '0.0.0.0' : 'localhost',
    port: 5173,
    strictPort: true,
    cors: true,
    allowedHosts: inSandbox ? true : [],
    hmr: inSandbox ? { protocol: 'wss', clientPort: 443 } : { overlay: true },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
