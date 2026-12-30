'use client';

import { motion } from 'framer-motion';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useStudioStore } from '@/lib/store';
import { sendPrompt } from '@/lib/studio-client';
import { AccountMenu } from './AccountMenu';
import { BuildProgress } from './BuildProgress';
import { ChatPanel } from './ChatPanel';
import { Wordmark } from './Logo';
import { PreviewPanel } from './PreviewPanel';
import { StatusBadge } from './StatusBadge';

const MIN_WIDTH = 320;
const MAX_WIDTH = 640;
const EASE = [0.16, 1, 0.3, 1] as const;

const clampWidth = (width: number): number => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width));

export function StudioWorkspace() {
  const takePendingPrompt = useStudioStore((state) => state.takePendingPrompt);
  const isStreaming = useStudioStore((state) => state.isStreaming);
  const [chatWidth, setChatWidth] = useState(400);
  const [dragging, setDragging] = useState(false);
  const [mobileView, setMobileView] = useState<'chat' | 'game'>('chat');
  const layout = useRef<HTMLDivElement>(null);

  // The prompt is taken from the store once, so a remount cannot send it twice.
  useEffect(() => {
    const prompt = takePendingPrompt();
    if (prompt) void sendPrompt(prompt);
  }, [takePendingPrompt]);

  // On a phone, move to the game when a build finishes.
  const wasStreaming = useRef(false);
  useEffect(() => {
    const finished = wasStreaming.current && !isStreaming;
    if (finished && useStudioStore.getState().status === 'running') setMobileView('game');
    wasStreaming.current = isStreaming;
  }, [isStreaming]);

  const onDrag = (event: PointerEvent): void => {
    if (dragging && layout.current) setChatWidth(clampWidth(event.clientX - layout.current.getBoundingClientRect().left));
  };
  const onResizeKey = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowLeft') setChatWidth((width) => clampWidth(width - 24));
    if (event.key === 'ArrowRight') setChatWidth((width) => clampWidth(width + 24));
  };

  return (
    <motion.main
      className="relative isolate flex h-dvh flex-col gap-3 p-3"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, filter: 'blur(10px)', transition: { duration: 0.3 } }}
      transition={{ duration: 0.5 }}
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10"
        style={{ background: 'radial-gradient(70% 50% at 62% 0%, color-mix(in oklab, var(--accent) 11%, transparent), transparent)' }}
      />
      <motion.header
        initial={{ y: -20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.6, ease: EASE }}
        className="flex h-9 shrink-0 items-center justify-between gap-3 px-1"
      >
        <Wordmark compact />
        <div role="group" aria-label="View" className="flex rounded-lg bg-white/[0.06] p-0.5 lg:hidden">
          {(['chat', 'game'] as const).map((view) => (
            <button
              key={view}
              type="button"
              aria-pressed={mobileView === view}
              onClick={() => setMobileView(view)}
              className={`h-7 rounded-md px-3 text-[13px] font-medium capitalize transition-colors ${mobileView === view ? 'bg-white/[0.14] text-white' : 'text-soft'}`}
            >
              {view}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <div className="max-md:hidden">
            <AccountMenu />
          </div>
          <StatusBadge />
        </div>
      </motion.header>

      <div ref={layout} className="flex min-h-0 flex-1">
        <motion.aside
          initial={{ x: -36, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ duration: 0.75, ease: EASE, delay: 0.08 }}
          style={{ '--chat-width': `${chatWidth}px` } as React.CSSProperties}
          className={`panel flex min-h-0 w-full flex-col overflow-hidden lg:flex lg:w-(--chat-width) lg:shrink-0 ${mobileView === 'chat' ? '' : 'max-lg:hidden'}`}
        >
          <BuildProgress />
          <ChatPanel />
        </motion.aside>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat"
          aria-valuenow={chatWidth}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          tabIndex={0}
          onKeyDown={onResizeKey}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
          }}
          onPointerMove={onDrag}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          className="group flex w-3 shrink-0 cursor-col-resize touch-none items-center justify-center max-lg:hidden"
        >
          <span className={`h-12 w-1 rounded-full transition-colors ${dragging ? 'bg-accent' : 'bg-white/10 group-hover:bg-white/35'}`} />
        </div>

        <motion.div
          initial={{ y: 36, opacity: 0, scale: 0.985 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          transition={{ duration: 0.85, ease: EASE, delay: 0.16 }}
          className={`flex min-h-0 min-w-0 flex-1 ${dragging ? 'pointer-events-none' : ''} ${mobileView === 'game' ? '' : 'max-lg:hidden'}`}
        >
          <PreviewPanel />
        </motion.div>
      </div>
    </motion.main>
  );
}
