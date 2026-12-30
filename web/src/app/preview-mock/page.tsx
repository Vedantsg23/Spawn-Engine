'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import type { MockBundle } from '@/lib/mock-sandbox';
import { createArena, type ArenaState } from './arena';

/**
 * What the preview iframe shows in Mock Mode. With ?sandbox=ID it plays the game in that
 * in-memory sandbox. Without one it plays Crystal Rush, a small built-in arena.
 */
export default function PreviewMockPage() {
  return (
    <Suspense>
      <PreviewMock />
    </Suspense>
  );
}

function PreviewMock() {
  const sandboxId = useSearchParams().get('sandbox');
  return <div className="h-dvh w-full overflow-hidden bg-obsidian">{sandboxId ? <SandboxGame sandboxId={sandboxId} /> : <BuiltInArena />}</div>;
}

type Load = { state: 'loading' } | { state: 'ready'; html: string } | { state: 'failed'; errors: string[] };

function reportToStudio(message: string): void {
  if (window.parent !== window) window.parent.postMessage({ source: 'spawnengine', type: 'error', message }, window.location.origin);
}

function SandboxGame({ sandboxId }: { sandboxId: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    const abort = new AbortController();
    const fail = (errors: string[]): void => {
      setLoad({ state: 'failed', errors });
      reportToStudio(errors.join('\n'));
    };
    fetch(`/api/sandbox/mock-bundle?sandboxId=${encodeURIComponent(sandboxId)}`, { signal: abort.signal })
      .then(async (response) => {
        const body = (await response.json()) as MockBundle | { error: string };
        if ('error' in body) fail([body.error]);
        else if (body.ok) setLoad({ state: 'ready', html: body.html });
        else fail(body.errors);
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) fail([error instanceof Error ? error.message : String(error)]);
      });
    return () => abort.abort();
  }, [sandboxId]);

  // Pass crash reports up to the studio, and its focus requests down to the game.
  useEffect(() => {
    const focusGame = (): void => frame.current?.focus();
    const onMessage = (event: MessageEvent<unknown>): void => {
      const data = event.data;
      if (typeof data !== 'object' || data === null || Reflect.get(data, 'source') !== 'spawnengine') return;
      if (event.source === frame.current?.contentWindow) reportToStudio(String(Reflect.get(data, 'message')));
      else if (event.source === window.parent && Reflect.get(data, 'type') === 'focus') focusGame();
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', focusGame);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', focusGame);
    };
  }, []);

  if (load.state === 'loading') return <p className="shimmer grid h-full place-items-center text-[15px]">Loading the game</p>;
  if (load.state === 'failed') {
    return (
      <div className="grid h-full place-items-center p-6">
        <div role="alert" className="panel w-full max-w-xl p-5">
          <h1 className="font-medium text-white">The game does not compile yet</h1>
          <pre className="mt-3 max-h-64 overflow-auto font-mono text-[12.5px] leading-relaxed whitespace-pre-wrap text-danger">{load.errors.join('\n')}</pre>
        </div>
      </div>
    );
  }
  return (
    // No allow-same-origin: generated code runs, but it cannot reach the studio's page, cookies or API.
    <iframe
      ref={frame}
      srcDoc={load.html}
      title="Game"
      sandbox="allow-scripts allow-pointer-lock"
      allow="autoplay; gamepad; focus-without-user-activation"
      onLoad={() => {
        if (document.hasFocus()) frame.current?.focus();
      }}
      className="block size-full border-0"
    />
  );
}

function BuiltInArena() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const arena = useRef<ReturnType<typeof createArena> | null>(null);
  const [state, setState] = useState<ArenaState>({ phase: 'ready', score: 0, best: 0, time: 45 });
  const [unsupported, setUnsupported] = useState(false);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      arena.current = createArena(canvas.current, setState);
    } catch (error) {
      console.error(error);
      setUnsupported(true);
    }
    return () => arena.current?.dispose();
  }, []);

  if (unsupported) return <p className="grid h-full place-items-center px-6 text-center text-soft">This game needs WebGL 2, which this browser has turned off.</p>;
  return (
    <div className="relative h-full">
      <canvas ref={canvas} tabIndex={0} aria-label="Crystal Rush" className="block size-full touch-none outline-none" />
      <div className="pointer-events-none absolute inset-x-4 top-4 flex justify-between text-sm font-semibold tabular-nums">
        <span className="glass rounded-[10px] px-3.5 py-2">Crystals {state.score}</span>
        <span className="glass rounded-[10px] px-3.5 py-2">{Math.ceil(state.time)}s</span>
      </div>
      {state.phase !== 'playing' && (
        <div className="absolute inset-0 grid place-items-center bg-obsidian/55 p-4">
          <div className="glass w-full max-w-sm rounded-2xl p-7 text-center">
            <h1 className="font-pixel text-2xl">{state.phase === 'ready' ? 'Crystal Rush' : `${state.score} crystals`}</h1>
            <p className="mt-3 text-[15px] leading-relaxed text-soft">
              {state.phase === 'ready'
                ? 'Grab crystals for 45 seconds and jump the red bars. Move with WASD, arrows or a drag. Jump with Space or a tap.'
                : `Your best this session is ${state.best}.`}
            </p>
            <button
              type="button"
              autoFocus
              onClick={() => arena.current?.start()}
              className="mt-6 h-11 w-full rounded-xl bg-accent font-semibold text-obsidian transition-[filter] hover:brightness-110"
            >
              {state.phase === 'ready' ? 'Play' : 'Play again'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
