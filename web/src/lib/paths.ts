const MAX_PATH_LENGTH = 200;

/**
 * Turns a path from the model or the browser into a clean path relative to the
 * game folder. Throws when it points outside the folder or into installed packages.
 */
export function normalizeSandboxPath(input: string): string {
  const segments = input
    .trim()
    .replaceAll('\\', '/')
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.');
  const path = segments.join('/');
  if (path === '' || path.length > MAX_PATH_LENGTH || !/^[\w@.+\-/ ]+$/.test(path)) {
    throw new Error(`Invalid path: ${input.slice(0, 80)}`);
  }
  if (input.trim().startsWith('/') || segments.includes('..')) {
    throw new Error(`Use a path inside the game folder, such as src/game/main.ts. Got: ${input}`);
  }
  if (segments[0] === 'node_modules' || segments[0] === '.git') {
    throw new Error(`${segments[0]} is managed by the sandbox and cannot be read or written.`);
  }
  return path;
}
