import path from 'node:path';
import type { NextConfig } from 'next';

const repoRoot = path.join(import.meta.dirname, '..');

const config: NextConfig = {
  // Keeps `next dev` from writing an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  devIndicators: false,
  // The API reads ../sandbox-template at runtime, so builds have to see the whole repository.
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  outputFileTracingIncludes: {
    '/api/**': ['../sandbox-template/**/*', './demo-games/**/*', './node_modules/three/**/*'],
  },
  outputFileTracingExcludes: {
    '/api/**': ['../sandbox-template/node_modules/**/*', '../sandbox-template/dist/**/*'],
  },
  // Native binaries and Node-only code that should not be bundled.
  serverExternalPackages: ['esbuild', '@daytonaio/sdk'],
};

export default config;
