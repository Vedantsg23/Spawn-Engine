import 'server-only';
import path from 'node:path';
import ts from 'typescript';

/** Where the game pretends to live, so that its imports of "three" find the installed types. */
const root = /* turbopackIgnore: true */ process.cwd();
const gameRoot = path.join(root, '__game__');
const MAX_ERRORS = 40;

// The same rules as sandbox-template/tsconfig.json.
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
  types: [],
  strict: true,
  noImplicitOverride: true,
  noFallthroughCasesInSwitch: true,
  isolatedModules: true,
  useDefineForClassFields: true,
  skipLibCheck: true,
  noEmit: true,
};

const VITE_TYPES = `interface ImportMeta { readonly env: { readonly DEV: boolean; readonly PROD: boolean }; readonly hot?: { accept(): void; dispose(run: () => void): void } }
declare module '*.glsl' { const text: string; export default text; }`;

/** Library files never change while the server runs, and reading them is the slow part. */
const libraryFiles = new Map<string, ts.SourceFile | undefined>();

/** Checks a game held in memory. Returns one line for each problem. */
export function findTypeErrors(files: ReadonlyMap<string, string>): string[] {
  const game = new Map([...files].filter(([file]) => /^src\/.*\.tsx?$/.test(file)).map(([file, text]) => [path.join(gameRoot, file), text]));
  game.set(path.join(gameRoot, 'src/vite-env.d.ts'), VITE_TYPES);
  const base = ts.createCompilerHost(OPTIONS);
  const host: ts.CompilerHost = {
    ...base,
    // Named here, because the bundled server cannot work out where TypeScript is installed.
    getDefaultLibLocation: () => path.join(root, 'node_modules/typescript/lib'),
    getDefaultLibFileName: () => path.join(root, 'node_modules/typescript/lib/lib.d.ts'),
    fileExists: (file) => game.has(file) || base.fileExists(file),
    readFile: (file) => game.get(file) ?? base.readFile(file),
    directoryExists: (folder) => folder.startsWith(gameRoot) || (base.directoryExists?.(folder) ?? true),
    getSourceFile: (file, languageVersion) => {
      const text = game.get(file);
      if (text !== undefined) return ts.createSourceFile(file, text, languageVersion);
      if (!libraryFiles.has(file)) libraryFiles.set(file, base.getSourceFile(file, languageVersion));
      return libraryFiles.get(file);
    },
  };
  const program = ts.createProgram([...game.keys()], OPTIONS, host);
  const problems = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  return problems.slice(0, MAX_ERRORS).map(({ file, start, code, messageText }) => {
    const text = `error TS${code}: ${ts.flattenDiagnosticMessageText(messageText, '\n')}`;
    if (!file || start === undefined) return text;
    const { line, character } = file.getLineAndCharacterOfPosition(start);
    return `${path.relative(gameRoot, file.fileName)}(${line + 1},${character + 1}): ${text}`;
  });
}
