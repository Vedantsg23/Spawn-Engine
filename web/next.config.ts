import path from 'node:path';
import type { NextConfig } from 'next';

const repoRoot = path.join(import.meta.dirname, '..');

/** What the type check of a game reads at runtime. */
const TYPE_FILES = [
  './node_modules/typescript/lib/typescript.js',
  './node_modules/typescript/lib/lib*.d.ts',
  ...['three', 'webxr', 'stats.js'].map((name) => `./node_modules/@types/${name}/**/*`),
  ...['@webgpu/types', '@tweenjs/tween.js', '@dimforge/rapier3d-compat', 'meshoptimizer', 'fflate'].map((name) => `./node_modules/${name}/**/*.{d.ts,json}`),
];

const config: NextConfig = {
  // Keeps `next dev` from writing an AGENTS.md into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  devIndicators: false,
  // The API reads ../sandbox-template at runtime, so builds have to see the whole repository.
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  outputFileTracingIncludes: {
    '/api/**': ['../sandbox-template/**/*', './demo-games/**/*', './node_modules/three/**/*', './node_modules/@esbuild/**/*', ...TYPE_FILES],
  },
  outputFileTracingExcludes: {
    '/api/**': ['../sandbox-template/node_modules/**/*', '../sandbox-template/dist/**/*'],
  },
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          // The studio frames its own /preview-mock page. Nobody else may frame the studio.
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // The game itself is an about:srcdoc frame, and may not turn into another website.
        source: '/play/:path*',
        headers: [{ key: 'Content-Security-Policy', value: "frame-ancestors 'self'; frame-src about:" }],
      },
    ]),
  poweredByHeader: false,
  // Native binaries and Node-only code that should not be bundled.
  serverExternalPackages: ['esbuild', 'typescript', '@daytonaio/sdk'],
};

export default config;
