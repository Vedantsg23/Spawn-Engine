'use client';

import { Maximize, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { fetchSharedGame } from '@/lib/games-client';
import { LogoMark } from './Logo';

type Load = { state: 'loading' } | { state: 'ready'; html: string } | { state: 'failed'; message: string };

/** Plays a game that someone shared. */
export function SharedGame({ shareId, title }: { shareId: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    fetchSharedGame(shareId, abort.signal).then(
      (html) => setLoad({ state: 'ready', html }),
      (error: unknown) => {
        if (!abort.signal.aborted) setLoad({ state: 'failed', message: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => abort.abort();
  }, [shareId]);

  const isReady = load.state === 'ready';
  return (
    <main className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line px-3">
        <h1 className="min-w-0 truncate text-[15px] font-medium">{title}</h1>
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" className="icon-button" aria-label="Restart" title="Restart" disabled={!isReady} onClick={() => setRound(round + 1)}>
            <RotateCw className="size-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Fullscreen"
            title="Fullscreen"
            disabled={!isReady}
            onClick={() => {
              // iPhones have no fullscreen for pages.
              stage.current?.requestFullscreen?.().then(
                () => frame.current?.focus(),
                (error: unknown) => console.warn('Fullscreen was refused', error),
              );
            }}
          >
            <Maximize className="size-4" aria-hidden="true" />
          </button>
          <Link href="/" className="ml-1 flex h-[34px] items-center gap-2 rounded-[9px] px-2.5 text-[13.5px] font-medium text-soft transition-colors hover:bg-white/[0.08] hover:text-white">
            <LogoMark className="size-5" />
            <span className="max-sm:sr-only">Made with SpawnEngine</span>
          </Link>
        </div>
      </header>
      <div ref={stage} className="relative min-h-0 flex-1 bg-obsidian">
        {load.state === 'loading' && <p className="shimmer grid h-full place-items-center text-[15px]">Loading the game</p>}
        {load.state === 'failed' && (
          <p role="alert" className="grid h-full place-items-center p-6 text-center text-soft">
            {load.message}
          </p>
        )}
        {load.state === 'ready' && (
          // No allow-same-origin: the game's code runs, but it cannot reach this page, cookies or the API.
          <iframe
            key={round}
            ref={frame}
            srcDoc={load.html}
            title={title}
            sandbox="allow-scripts allow-pointer-lock"
            allow="autoplay; gamepad; focus-without-user-activation"
            onLoad={() => frame.current?.focus()}
            className="block size-full border-0"
          />
        )}
      </div>
    </main>
  );
}
