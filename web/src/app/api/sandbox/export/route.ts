import JSZip from 'jszip';
import { type NextRequest, type NextResponse } from 'next/server';
import { requirePlayer } from '@/lib/auth';
import { listSandboxFiles } from '@/lib/daytona';
import { badRequest, errorResponse } from '@/lib/http';
import { requireGame } from '@/lib/usage';

export const maxDuration = 60;

const FOLDER = 'spawnengine-game';

const README = `# Your SpawnEngine game

You need Node.js 20.19 or newer.

    npm install && npm run dev

Then open http://localhost:5173.

- src/game/main.ts is the game.
- src/engine/ is the small Three.js engine it runs on.
- npm run build writes a static site to dist/ that you can host anywhere.
`;

/** GET /api/sandbox/export?sandboxId=... downloads the game as a runnable Vite project. */
export async function GET(request: NextRequest): Promise<Response | NextResponse> {
  const sandboxId = request.nextUrl.searchParams.get('sandboxId');
  if (!sandboxId) return badRequest('sandboxId is required.');
  try {
    await requireGame(await requirePlayer(request), sandboxId);
    const files = await listSandboxFiles(sandboxId);
    if (files.length === 0) return badRequest('This sandbox has no files yet.');
    const zip = new JSZip();
    zip.file(`${FOLDER}/README.md`, README);
    zip.file(`${FOLDER}/.gitignore`, 'node_modules/\ndist/\n');
    for (const file of files) zip.file(`${FOLDER}/${file.path}`, file.content);
    const archive = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
    return new Response(archive, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${FOLDER}.zip"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
