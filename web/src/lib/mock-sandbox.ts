import 'server-only';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getCache } from '@vercel/functions';
import { build, type Plugin } from 'esbuild';
import { loadSavedFiles, savedVersion } from './game-files';
import { findTypeErrors } from './typecheck';
import type { SandboxFile } from './types';

export interface MockSandbox {
  id: string;
  files: Map<string, string>;
  log: string;
  /** Goes up with every save, so the newest copy can be told apart. */
  version: number;
}

export interface CommandResult {
  exitCode: number;
  output: string;
}

const MAX_SANDBOXES = 25;
const MAX_LOG = 100_000;

// Kept on globalThis so sandboxes survive hot reloads and are shared by every route bundle.
const shared = globalThis as typeof globalThis & { __spawnMockSandboxes?: Map<string, MockSandbox> };
const sandboxes = (shared.__spawnMockSandboxes ??= new Map());

export function createMockSandbox(): MockSandbox {
  const sandbox: MockSandbox = { id: `mock-${randomUUID().slice(0, 12)}`, files: new Map(), log: '', version: 0 };
  remember(sandbox);
  return sandbox;
}

function remember(sandbox: MockSandbox): void {
  sandboxes.set(sandbox.id, sandbox);
  for (const id of sandboxes.keys()) {
    if (sandboxes.size <= MAX_SANDBOXES) break;
    sandboxes.delete(id);
  }
}

// On Vercel the next request can reach a different server, so games are also put in its shared cache.
const CACHE_SECONDS = 24 * 60 * 60;
const cacheKey = (id: string): string => `mock-sandbox:${id}`;
type StoredSandbox = Omit<MockSandbox, 'files'> & { files: [string, string][] };

export async function getMockSandbox(id: string): Promise<MockSandbox | undefined> {
  const local = sandboxes.get(id);
  const stored = process.env.VERCEL ? ((await getCache().get(cacheKey(id))) as StoredSandbox | null | undefined) : null;
  const newest = Math.max(local?.version ?? 0, stored?.version ?? 0);
  // The cache forgets games and differs between regions, so the copy in the database can be newer.
  const saved = savedVersion(id) > newest || (!local && !stored) ? await loadSavedFiles(id) : null;
  if (saved && saved.version > newest) {
    const sandbox: MockSandbox = { id, files: saved.files, log: '[mock] opened the saved game\n', version: saved.version };
    remember(sandbox);
    return sandbox;
  }
  if (!stored || (local && local.version >= stored.version)) return local;
  const sandbox: MockSandbox = { ...stored, files: new Map(stored.files) };
  remember(sandbox);
  return sandbox;
}

/** Call after changing a sandbox. */
export async function saveMockSandbox(sandbox: MockSandbox): Promise<void> {
  sandbox.version += 1;
  if (!process.env.VERCEL) return;
  await getCache().set(cacheKey(sandbox.id), { ...sandbox, files: [...sandbox.files] } satisfies StoredSandbox, { ttl: CACHE_SECONDS });
}

export async function deleteMockSandbox(id: string): Promise<void> {
  sandboxes.delete(id);
  if (process.env.VERCEL) await getCache().delete(cacheKey(id));
}

export function appendMockLog(sandbox: MockSandbox, line: string): void {
  sandbox.log = `${sandbox.log}${line}\n`.slice(-MAX_LOG);
}

export function listMockFiles(sandbox: MockSandbox): SandboxFile[] {
  return [...sandbox.files].map(([file, content]) => ({ path: file, content })).sort((a, b) => a.path.localeCompare(b.path));
}

const LOADERS = { '.ts': 'ts', '.tsx': 'tsx', '.js': 'js', '.jsx': 'jsx', '.json': 'json', '.css': 'css', '.glsl': 'text' } as const;

function loaderFor(file: string): (typeof LOADERS)[keyof typeof LOADERS] | undefined {
  return LOADERS[path.posix.extname(file) as keyof typeof LOADERS];
}

/** Resolves imports from the in-memory files, and only `three` from disk. */
function virtualFiles(files: Map<string, string>): Plugin {
  return {
    name: 'mock-sandbox',
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, (args) => {
        // Imports made inside three itself resolve normally.
        if (args.namespace === 'file' && args.kind !== 'entry-point') return undefined;
        if (args.pluginData === 'three') return undefined;
        if (/^three($|\/(addons|examples\/jsm)\/)/.test(args.path)) {
          return builder.resolve(args.path, {
            kind: args.kind,
            resolveDir: /* turbopackIgnore: true */ process.cwd(),
            pluginData: 'three',
          });
        }
        const isRelative = args.path.startsWith('.');
        if (!isRelative && !args.path.startsWith('/')) {
          return { errors: [{ text: `Package "${args.path}" is not available in Mock Mode. Only "three" is.` }] };
        }
        const base = isRelative ? path.posix.join(path.posix.dirname(args.importer), args.path) : args.path.slice(1);
        const match = ['', '.ts', '.tsx', '.js', '/index.ts'].map((suffix) => base + suffix).find((file) => files.has(file));
        return match
          ? { path: match, namespace: 'sandbox' }
          : { errors: [{ text: `Cannot find "${args.path}" imported by ${args.importer || 'index.html'}` }] };
      });
      builder.onLoad({ filter: /.*/, namespace: 'sandbox' }, (args) => {
        const loader = loaderFor(args.path);
        return loader
          ? { contents: files.get(args.path) ?? '', loader }
          : { errors: [{ text: `No loader for ${args.path}` }] };
      });
    },
  };
}

export interface MockBundle {
  ok: boolean;
  html: string;
  errors: string[];
}

const SCRIPT_TAG = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/i;

/** Compiles the game in memory into a single HTML page that needs no server. */
export async function bundleMockSandbox(sandbox: Pick<MockSandbox, 'files'>): Promise<MockBundle> {
  const index = sandbox.files.get('index.html') ?? '';
  const entry = SCRIPT_TAG.exec(index)?.[1];
  if (!entry) return { ok: false, html: '', errors: ['index.html has no <script type="module" src="..."> entry.'] };
  try {
    const result = await build({
      entryPoints: [entry.startsWith('/') ? entry : `/${entry.replace(/^\.\//, '')}`],
      bundle: true,
      write: false,
      outdir: '/out',
      format: 'esm',
      target: 'es2022',
      minify: true,
      keepNames: true,
      legalComments: 'none',
      logLevel: 'silent',
      define: { 'import.meta.env.DEV': 'true', 'import.meta.env.PROD': 'false', 'import.meta.hot': 'undefined' },
      plugins: [virtualFiles(sandbox.files)],
    });
    const output = (extension: string): string => result.outputFiles.find((file) => file.path.endsWith(extension))?.text ?? '';
    const script = output('.js').replace(/<\/(script)/gi, '<\\/$1').replaceAll('<!--', '<\\!--');
    const style = output('.css').replace(/<\/(style)/gi, '<\\/$1');
    const html = index
      .replace(SCRIPT_TAG, () => `<script type="module">${script}</script>`)
      .replace(/<\/head>/i, () => `<style>${style}</style></head>`);
    return { ok: true, html, errors: [] };
  } catch (error) {
    return { ok: false, html: '', errors: describeBuildErrors(error) };
  }
}

function describeBuildErrors(error: unknown): string[] {
  if (error instanceof Error && 'errors' in error && Array.isArray(error.errors)) {
    return error.errors.map((item: { text: string; location: { file: string; line: number; column: number } | null }) =>
      item.location
        ? `${item.location.file.replace(/^sandbox:/, '')}:${item.location.line}:${item.location.column + 1} ${item.text}`
        : item.text,
    );
  }
  return [error instanceof Error ? error.message : String(error)];
}

/** Supports the few commands the agent needs. Anything else says so instead of pretending to work. */
export async function runMockCommand(sandbox: MockSandbox, command: string): Promise<CommandResult> {
  const trimmed = command.trim();
  if (/^(npx\s+tsc\b.*|npm run (typecheck|build)|npx vite build)$/.test(trimmed)) {
    const bundle = await bundleMockSandbox(sandbox);
    const errors = bundle.ok ? findTypeErrors(sandbox.files) : bundle.errors;
    return errors.length === 0 ? { exitCode: 0, output: 'No errors.' } : { exitCode: 1, output: errors.join('\n') };
  }
  const list = /^(?:ls|find)(?:\s+(?:-\S+\s+)*)?([\w./-]*)/.exec(trimmed);
  if (list && !/[|;&]/.test(trimmed)) {
    const prefix = (list[1] ?? '').replace(/^\.\/?/, '').replace(/\/$/, '');
    const matches = [...sandbox.files.keys()].filter((file) => !prefix || file === prefix || file.startsWith(`${prefix}/`));
    return matches.length > 0
      ? { exitCode: 0, output: matches.sort().join('\n') }
      : { exitCode: 1, output: `No such file or directory: ${prefix}` };
  }
  return {
    exitCode: 127,
    output: `Mock Mode has no shell, so "${trimmed.slice(0, 80)}" was not run. Available: npx tsc --noEmit, npm run build, ls.`,
  };
}
