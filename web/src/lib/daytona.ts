import 'server-only';
import { Daytona, DaytonaNotFoundError, type Sandbox } from '@daytonaio/sdk';
import {
  appendMockLog,
  bundleMockSandbox,
  createMockSandbox,
  deleteMockSandbox,
  getMockSandbox,
  listMockFiles,
  runMockCommand,
  saveMockSandbox,
  type CommandResult,
  type MockSandbox,
} from './mock-sandbox';
import { normalizeSandboxPath } from './paths';
import { readTemplateFiles } from './template';
import type { SandboxFile, SandboxMode } from './types';

export type { CommandResult } from './mock-sandbox';

const PREVIEW_PORT = 5173;
/** The longest a signed preview link can live. */
const PREVIEW_LINK_SECONDS = 86_400;
const AUTO_STOP_MINUTES = 30;
const AUTO_DELETE_MINUTES = 24 * 60;
const APP_LABEL = { app: 'spawnengine' } as const;
const PROJECT_FOLDER = 'spawn-game';
const VITE_LOG = '/tmp/spawn-vite.log';
const COMMAND_TIMEOUT_SECONDS = 120;
const MAX_OUTPUT = 12_000;
const TEXT_EXTENSIONS = ['ts', 'tsx', 'js', 'jsx', 'json', 'css', 'html', 'glsl', 'md', 'svg', 'txt'];

export class SandboxNotFoundError extends Error {
  constructor(id: string) {
    super(`Sandbox ${id} no longer exists. Start a new game to get a fresh one.`);
    this.name = 'SandboxNotFoundError';
  }
}

/** Mock Mode is on when asked for, and whenever there is no Daytona key to use. */
export function getSandboxMode(): SandboxMode {
  return process.env.USE_MOCK_SANDBOX === 'true' || !process.env.DAYTONA_API_KEY ? 'mock' : 'daytona';
}

let client: Daytona | undefined;

function daytona(): Daytona {
  client ??= new Daytona({
    apiKey: process.env.DAYTONA_API_KEY,
    apiUrl: process.env.DAYTONA_SERVER_URL || undefined,
    target: process.env.DAYTONA_TARGET || undefined,
  });
  return client;
}

async function requireMock(id: string): Promise<MockSandbox> {
  const sandbox = await getMockSandbox(id);
  if (!sandbox) throw new SandboxNotFoundError(id);
  return sandbox;
}

function isMockId(id: string): boolean {
  return id.startsWith('mock-');
}

/** Loads a sandbox, refusing any that this app did not create. Ids come from the browser. */
async function requireRemote(id: string): Promise<Sandbox> {
  if (!/^[\w-]{1,100}$/.test(id)) throw new SandboxNotFoundError(id);
  let sandbox: Sandbox;
  try {
    sandbox = await daytona().get(id);
  } catch (error) {
    if (error instanceof DaytonaNotFoundError) throw new SandboxNotFoundError(id);
    throw error;
  }
  if (sandbox.labels?.app !== APP_LABEL.app) throw new SandboxNotFoundError(id);
  return sandbox;
}

const projectPaths = new Map<string, string>();

async function projectPath(sandbox: Sandbox): Promise<string> {
  const known = projectPaths.get(sandbox.id);
  if (known) return known;
  const root = (await sandbox.getWorkDir()) ?? (await sandbox.getUserHomeDir());
  if (!root) throw new Error('Daytona did not report a working directory for this sandbox.');
  const path = `${root.replace(/\/$/, '')}/${PROJECT_FOLDER}`;
  projectPaths.set(sandbox.id, path);
  return path;
}

/** Creates an empty sandbox. Call scaffoldSandbox next. */
export async function createSandbox(): Promise<{ id: string; mode: SandboxMode }> {
  if (getSandboxMode() === 'mock') {
    const sandbox = createMockSandbox();
    appendMockLog(sandbox, `[mock] created in-memory sandbox ${sandbox.id}`);
    await saveMockSandbox(sandbox);
    return { id: sandbox.id, mode: 'mock' };
  }
  const sandbox = await daytona().create(
    {
      language: 'typescript',
      labels: APP_LABEL,
      autoStopInterval: AUTO_STOP_MINUTES,
      autoDeleteInterval: AUTO_DELETE_MINUTES,
    },
    { timeout: 120 },
  );
  return { id: sandbox.id, mode: 'daytona' };
}

/** Copies in the engine template and installs its packages. Safe to call again on a finished sandbox. */
export async function scaffoldSandbox(id: string): Promise<{ created: boolean; output: string }> {
  if (isMockId(id)) {
    const sandbox = await requireMock(id);
    if (sandbox.files.size > 0) return { created: false, output: '' };
    for (const file of await readTemplateFiles()) sandbox.files.set(file.path, file.content);
    appendMockLog(sandbox, `[mock] scaffolded ${sandbox.files.size} files from sandbox-template`);
    await saveMockSandbox(sandbox);
    return { created: true, output: '' };
  }

  const sandbox = await ensureStarted(await requireRemote(id));
  const project = await projectPath(sandbox);
  const installed = await sandbox.process.executeCommand(`test -d '${project}/node_modules/three'`);
  if (installed.exitCode === 0) return { created: false, output: '' };

  const files = await readTemplateFiles();
  const folders = new Set(files.map((file) => `'${project}/${file.path.split('/').slice(0, -1).join('/')}'`));
  await sandbox.process.executeCommand(`mkdir -p ${[...folders].join(' ')}`);
  await sandbox.fs.uploadFiles(
    files.map((file) => ({ source: Buffer.from(file.content), destination: `${project}/${file.path}` })),
  );
  const install = await sandbox.process.executeCommand('npm install --no-audit --no-fund 2>&1', project, undefined, 240);
  if (install.exitCode !== 0) throw new Error(`npm install failed in the sandbox:\n${tail(install.result)}`);
  return { created: true, output: tail(install.result) };
}

export async function writeSandboxFile(id: string, path: string, content: string): Promise<SandboxFile> {
  const file = { path: normalizeSandboxPath(path), content };
  if (isMockId(id)) {
    const sandbox = await requireMock(id);
    sandbox.files.set(file.path, content);
    appendMockLog(sandbox, `[mock] updated ${file.path} (${content.split('\n').length} lines)`);
    await saveMockSandbox(sandbox);
    return file;
  }
  const sandbox = await requireRemote(id);
  const project = await projectPath(sandbox);
  const folder = file.path.split('/').slice(0, -1).join('/');
  if (folder) await sandbox.process.executeCommand(`mkdir -p '${project}/${folder}'`);
  await sandbox.fs.uploadFile(Buffer.from(content), `${project}/${file.path}`);
  return file;
}

export async function readSandboxFile(id: string, path: string): Promise<string> {
  const file = normalizeSandboxPath(path);
  if (isMockId(id)) {
    const content = (await requireMock(id)).files.get(file);
    if (content === undefined) throw new Error(`No such file: ${file}`);
    return content;
  }
  const sandbox = await requireRemote(id);
  const buffer = await sandbox.fs.downloadFile(`${await projectPath(sandbox)}/${file}`);
  return buffer.toString('utf8');
}

/** Every text file in the game, without installed packages or build output. */
export async function listSandboxFiles(id: string): Promise<SandboxFile[]> {
  if (isMockId(id)) return listMockFiles(await requireMock(id));

  const sandbox = await requireRemote(id);
  const project = await projectPath(sandbox);
  const names = TEXT_EXTENSIONS.map((extension) => `-name '*.${extension}'`).join(' -o ');
  const found = await sandbox.process.executeCommand(
    `find . \\( -name node_modules -o -name dist -o -name .git \\) -prune -o -type f -size -256k \\( ${names} \\) -print`,
    project,
  );
  if (found.exitCode !== 0) return [];
  const paths = found.result
    .split('\n')
    .map((line) => line.trim().replace(/^\.\//, ''))
    .filter((line) => line !== '' && line !== 'package-lock.json')
    .sort((a, b) => a.localeCompare(b));
  if (paths.length === 0) return [];

  const downloads = await sandbox.fs.downloadFiles(paths.map((path) => ({ source: `${project}/${path}` })));
  const contents = new Map(downloads.map((item) => [item.source, item]));
  return paths.flatMap((path) => {
    const item = contents.get(`${project}/${path}`);
    return item?.result === undefined ? [] : [{ path, content: item.result.toString() }];
  });
}

/** Runs one command in the game folder. The preview server is managed separately. */
export async function runSandboxCommand(id: string, command: string, secondsLeft: number): Promise<CommandResult> {
  if (/\b(npm run (dev|preview)|npm start|vite(?! build)(\s|$))/.test(command)) {
    return { exitCode: 1, output: 'SpawnEngine already runs the preview server and reloads it when files change.' };
  }
  if (isMockId(id)) return runMockCommand(await requireMock(id), command);
  const sandbox = await requireRemote(id);
  const project = await projectPath(sandbox);
  const timeout = Math.floor(Math.min(COMMAND_TIMEOUT_SECONDS, secondsLeft));
  if (timeout < 10) return { exitCode: 1, output: 'Not run yet, because this part of the build is out of time. Run it again.' };
  const result = await sandbox.process.executeCommand(`(${command}\n) 2>&1`, project, undefined, timeout);
  return { exitCode: result.exitCode, output: tail(result.result) };
}

export async function deleteSandbox(id: string): Promise<void> {
  if (isMockId(id)) {
    await deleteMockSandbox(id);
    return;
  }
  const sandbox = await requireRemote(id);
  projectPaths.delete(id);
  await sandbox.delete();
}

/** Starts the preview server if it is not already up, and returns a URL for the iframe. */
export async function startPreviewServer(id: string): Promise<string> {
  if (isMockId(id)) {
    const sandbox = await requireMock(id);
    const bundle = await bundleMockSandbox(sandbox);
    for (const error of bundle.errors) appendMockLog(sandbox, `[mock] build error: ${error}`);
    if (bundle.ok) appendMockLog(sandbox, '[mock] compiled, preview ready');
    await saveMockSandbox(sandbox);
    if (!bundle.ok) throw new Error(`The game does not compile yet. Ask me to fix it:\n${tail(bundle.errors.join('\n'))}`);
    return mockPreviewUrl(id);
  }

  const sandbox = await ensureStarted(await requireRemote(id));
  if (!(await isPreviewUp(sandbox))) {
    const session = `vite-${Date.now()}`;
    await sandbox.process.createSession(session);
    await sandbox.process.executeSessionCommand(session, {
      command: `cd '${await projectPath(sandbox)}' && SPAWN_SANDBOX=1 npm run dev >> ${VITE_LOG} 2>&1`,
      runAsync: true,
    });
    const deadline = Date.now() + 45_000;
    while (!(await isPreviewUp(sandbox))) {
      if (Date.now() > deadline) {
        const log = await sandbox.process.executeCommand(`tail -n 30 ${VITE_LOG}`);
        throw new Error(`The preview server did not start:\n${tail(log.result)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const preview = await sandbox.getSignedPreviewUrl(PREVIEW_PORT, PREVIEW_LINK_SECONDS);
  return preview.url;
}

/** The preview of a finished game. Unlike startPreviewServer it does not mind a game with errors: the preview shows them. */
export async function openPreview(id: string): Promise<string> {
  if (!isMockId(id)) return startPreviewServer(id);
  await requireMock(id);
  return mockPreviewUrl(id);
}

/** Puts saved files into a new in-memory sandbox and returns its id. */
export async function restoreSandbox(files: Map<string, string>): Promise<string> {
  const sandbox = createMockSandbox();
  sandbox.files = files;
  appendMockLog(sandbox, '[mock] opened the saved game');
  await saveMockSandbox(sandbox);
  return sandbox.id;
}

const mockPreviewUrl = (id: string): string => `/preview-mock?sandbox=${encodeURIComponent(id)}`;

/** Returns preview server output after `offset` bytes, and the offset to pass next time. */
export async function readSandboxLogs(id: string, offset: number): Promise<{ text: string; offset: number }> {
  if (isMockId(id)) {
    const { log } = await requireMock(id);
    return { text: log.slice(offset), offset: log.length };
  }
  const sandbox = await requireRemote(id);
  const result = await sandbox.process.executeCommand(`tail -c +${Math.max(0, Math.floor(offset)) + 1} ${VITE_LOG} 2>/dev/null`);
  const text = result.result.replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, '');
  return { text, offset: offset + Buffer.byteLength(result.result) };
}

async function ensureStarted(sandbox: Sandbox): Promise<Sandbox> {
  if (sandbox.state !== 'started') await sandbox.start(120);
  return sandbox;
}

async function isPreviewUp(sandbox: Sandbox): Promise<boolean> {
  const probe = await sandbox.process.executeCommand(
    `node -e "fetch('http://127.0.0.1:${PREVIEW_PORT}/').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`,
  );
  return probe.exitCode === 0;
}

function tail(text: string): string {
  return text.length > MAX_OUTPUT ? `[earlier output cut]\n${text.slice(-MAX_OUTPUT)}` : text;
}
