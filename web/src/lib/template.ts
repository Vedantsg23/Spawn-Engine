import 'server-only';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { SandboxFile } from './types';

const SKIPPED = new Set(['node_modules', 'dist', '.vite', '.DS_Store']);

const webRoot = /* turbopackIgnore: true */ process.cwd();
const templateRoot = path.join(webRoot, '..', 'sandbox-template');
const demoRoot = path.join(webRoot, 'demo-games');

async function walk(directory: string, prefix: string): Promise<SandboxFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter((entry) => !SKIPPED.has(entry.name))
      .map(async (entry): Promise<SandboxFile[]> => {
        const absolute = path.join(directory, entry.name);
        const relative = prefix + entry.name;
        if (entry.isDirectory()) return walk(absolute, `${relative}/`);
        return [{ path: relative, content: await readFile(absolute, 'utf8') }];
      }),
  );
  return nested.flat();
}

/** Every file a new game starts with, read from sandbox-template/. */
export async function readTemplateFiles(): Promise<SandboxFile[]> {
  const files = await walk(templateRoot, '');
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

let starterGame: Promise<string> | undefined;

/** The example that a new sandbox holds until the agent writes the real game. */
export function readStarterGame(): Promise<string> {
  return (starterGame ??= readFile(path.join(templateRoot, 'src/game/main.ts'), 'utf8'));
}

/** Source of one of the prebuilt games used by the demo agent. */
export function readDemoGame(name: 'neon-runner' | 'space-shooter' | 'gravity-maze' | 'voxel-arena'): Promise<string> {
  return readFile(path.join(demoRoot, `${name}.ts`), 'utf8');
}
