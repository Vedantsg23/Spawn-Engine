'use client';

import { AnimatePresence, motion } from 'framer-motion';
import {
  Code2,
  Download,
  ExternalLink,
  Gamepad2,
  LoaderCircle,
  Maximize,
  Monitor,
  RotateCw,
  Smartphone,
  SquareTerminal,
  TriangleAlert,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccountStore } from '@/lib/account';
import { sendPrompt } from '@/lib/studio-client';
import { useStudioStore, type StudioTab } from '@/lib/store';
import type { SandboxStatus } from '@/lib/types';
import { CodeViewer } from './CodeViewer';
import { LogoMark } from './Logo';
import { ShareButton } from './ShareButton';
import { TerminalView } from './TerminalView';

const TABS: readonly { id: StudioTab; label: string; icon: typeof Code2 }[] = [
  { id: 'preview', label: 'Preview', icon: Gamepad2 },
  { id: 'code', label: 'Code', icon: Code2 },
  { id: 'terminal', label: 'Terminal', icon: SquareTerminal },
];

export function PreviewPanel() {
  const activeTab = useStudioStore((state) => state.activeTab);
  const setActiveTab = useStudioStore((state) => state.setActiveTab);
  const sandbox = useStudioStore((state) => state.sandbox);
  const isStreaming = useStudioStore((state) => state.isStreaming);
  const reloadPreview = useStudioStore((state) => state.reloadPreview);
  const shareId = useStudioStore((state) => state.shareId);
  const setShareId = useStudioStore((state) => state.setShareId);
  const canShare = useAccountStore((state) => state.account?.mode === 'login');
  const [aspect, setAspect] = useState<'desktop' | 'mobile'>('desktop');
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const isReady = Boolean(sandbox?.previewUrl);
  const onPreview = activeTab === 'preview';

  const focusGame = (): void => {
    frame.current?.focus();
    frame.current?.contentWindow?.postMessage({ source: 'spawnengine', type: 'focus' }, '*');
  };

  return (
    <section aria-label="Game" className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line px-2.5 py-2">
        <div role="tablist" aria-label="Views" className="flex gap-0.5">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={activeTab === id}
              aria-controls={`panel-${id}`}
              onClick={() => setActiveTab(id)}
              className={`relative flex h-[34px] items-center gap-2 rounded-[9px] px-3 text-[13.5px] font-medium transition-colors ${activeTab === id ? 'text-white' : 'text-soft hover:text-white'}`}
            >
              {activeTab === id && (
                <motion.span
                  layoutId="active-tab"
                  className="absolute inset-0 rounded-[9px] bg-white/[0.09] shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              <Icon className={`relative size-4 ${activeTab === id ? 'text-accent' : ''}`} aria-hidden="true" />
              <span className="relative">{label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          {onPreview && (
            <>
              <ToolbarButton label="Reload" disabled={!isReady} onClick={reloadPreview} icon={RotateCw} />
              <ToolbarButton label="Focus input" disabled={!isReady} onClick={focusGame} icon={Gamepad2} />
              <ToolbarButton
                label={aspect === 'desktop' ? 'Show mobile size' : 'Show desktop size'}
                pressed={aspect === 'mobile'}
                disabled={!isReady}
                onClick={() => setAspect(aspect === 'desktop' ? 'mobile' : 'desktop')}
                icon={aspect === 'desktop' ? Smartphone : Monitor}
              />
              <ToolbarButton
                label="Fullscreen"
                disabled={!isReady}
                onClick={() => {
                  stage.current?.requestFullscreen().then(focusGame, (error: unknown) => console.warn('Fullscreen was refused', error));
                }}
                icon={Maximize}
              />
              {sandbox?.previewUrl && (
                <a href={sandbox.previewUrl} target="_blank" rel="noreferrer" className="icon-button" aria-label="Open in a new tab" title="Open in a new tab">
                  <ExternalLink className="size-4" aria-hidden="true" />
                </a>
              )}
            </>
          )}
          {canShare && sandbox && (
            <ShareButton key={sandbox.id} gameId={sandbox.id} shareId={shareId} onChange={setShareId} disabled={!isReady || isStreaming} />
          )}
          <ExportButton sandboxId={sandbox?.id} disabled={!isReady || isStreaming} />
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {/* The preview stays mounted under the other tabs, so switching does not restart the game. */}
        <div
          role="tabpanel"
          id="panel-preview"
          aria-labelledby="tab-preview"
          inert={!onPreview}
          className={`absolute inset-0 transition-opacity duration-300 ${onPreview ? 'opacity-100' : 'opacity-0'}`}
        >
          <PreviewStage frame={frame} stage={stage} aspect={aspect} />
        </div>
        <AnimatePresence mode="wait">
          {!onPreview && (
            <motion.div
              key={activeTab}
              role="tabpanel"
              id={`panel-${activeTab}`}
              aria-labelledby={`tab-${activeTab}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className="absolute inset-0 bg-obsidian"
            >
              {activeTab === 'code' ? <CodeViewer /> : <TerminalView />}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

interface ToolbarButtonProps {
  label: string;
  icon: typeof Code2;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
}

function ToolbarButton({ label, icon: Icon, onClick, disabled, pressed }: ToolbarButtonProps) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}

function ExportButton({ sandboxId, disabled }: { sandboxId: string | undefined; disabled: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const download = async (): Promise<void> => {
    if (!sandboxId) return;
    setState('busy');
    try {
      const response = await fetch(`/api/sandbox/export?sandboxId=${encodeURIComponent(sandboxId)}`);
      if (!response.ok) throw new Error(`Export failed with status ${response.status}`);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'spawnengine-game.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState('idle');
    } catch (error) {
      console.error(error);
      setState('failed');
      setTimeout(() => setState('idle'), 3000);
    }
  };
  const Icon = state === 'busy' ? LoaderCircle : Download;
  return (
    <button
      type="button"
      disabled={disabled || state === 'busy'}
      onClick={() => void download()}
      title="Download the game as a runnable project"
      className="ml-1.5 flex h-[34px] items-center gap-2 rounded-[9px] bg-[#e9eef3] px-3 text-[13.5px] font-medium whitespace-nowrap text-obsidian transition-colors hover:bg-white disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-faint"
    >
      <Icon className={`size-4 ${state === 'busy' ? 'animate-spin' : ''}`} aria-hidden="true" />
      {state === 'failed' ? 'Export failed' : 'Export Game'}
    </button>
  );
}

interface PreviewStageProps {
  frame: React.RefObject<HTMLIFrameElement | null>;
  stage: React.RefObject<HTMLDivElement | null>;
  aspect: 'desktop' | 'mobile';
}

function PreviewStage({ frame, stage, aspect }: PreviewStageProps) {
  const url = useStudioStore((state) => state.sandbox?.previewUrl);
  const previewKey = useStudioStore((state) => state.previewKey);
  const gameError = useStudioStore((state) => state.gameError);
  const setGameError = useStudioStore((state) => state.setGameError);
  const appendLog = useStudioStore((state) => state.appendLog);
  const isStreaming = useStudioStore((state) => state.isStreaming);

  // Games report their own crashes with postMessage. Only listen to our iframe.
  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data;
      if (typeof data !== 'object' || data === null) return;
      if (Reflect.get(data, 'source') !== 'spawnengine' || Reflect.get(data, 'type') !== 'error') return;
      const message = String(Reflect.get(data, 'message')).slice(0, 600);
      if (useStudioStore.getState().gameError === message) return;
      setGameError(message);
      appendLog(`[game] error: ${message}`);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frame, setGameError, appendLog]);

  if (!url) return <SpawningStage />;
  return (
    <div ref={stage} className="relative grid h-full place-items-center bg-[#07090b]">
      <motion.div
        layout
        transition={{ type: 'spring', stiffness: 210, damping: 28 }}
        className={
          aspect === 'mobile'
            ? 'aspect-[9/19] h-[min(94%,780px)] max-w-full overflow-hidden rounded-[34px] border-[7px] border-[#1c222b] shadow-[0_0_0_1px_rgb(255_255_255/0.12)]'
            : 'size-full overflow-hidden'
        }
      >
        <motion.iframe
          key={previewKey}
          ref={frame}
          src={url}
          title="Game preview"
          allow="fullscreen; autoplay; gamepad; focus-without-user-activation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6 }}
          onLoad={(event) => {
            // Let the person play right away, unless they are typing a message.
            if (document.activeElement === document.body) event.currentTarget.focus();
          }}
          className="block size-full border-0 bg-obsidian"
        />
      </motion.div>
      <AnimatePresence>
        {gameError && !isStreaming && (
          <motion.div
            role="alert"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            className="absolute inset-x-4 bottom-4 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-danger/35 bg-[#1b1216] p-3 pl-4"
          >
            <TriangleAlert className="size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0 flex-1 text-[13.5px]">
              <p className="font-medium text-white">The game hit an error</p>
              <p className="truncate font-mono text-xs text-[#ffc2ca]" title={gameError}>
                {gameError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void sendPrompt(`The game crashed with this error. Find the cause and fix it:\n${gameError}`)}
              className="flex h-9 shrink-0 items-center gap-2 rounded-lg bg-[#e9eef3] px-3 text-[13.5px] font-medium text-obsidian hover:bg-white"
            >
              <Wand2 className="size-4" aria-hidden="true" /> Fix it
            </button>
            <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setGameError(null)}>
              <X className="size-4" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const STAGE_TEXT: Record<SandboxStatus, string> = {
  idle: 'No game yet',
  provisioning: 'Opening a fresh sandbox',
  scaffolding: 'Laying down the engine',
  building: 'Writing your game',
  starting: 'Starting the preview',
  running: 'Loading the preview',
  error: 'The build stopped',
};

/** What the stage shows until there is a game: the beam, waiting to land. */
function SpawningStage() {
  const status = useStudioStore((state) => state.status);
  const code = useStudioStore((state) => state.files.find((file) => file.path === 'src/game/main.ts')?.content);
  const isWorking = status !== 'idle' && status !== 'error';
  return (
    <div className="relative h-full overflow-hidden bg-obsidian">
      {code && status === 'building' && (
        <pre
          aria-hidden="true"
          className="absolute inset-0 overflow-hidden p-8 font-mono text-xs leading-relaxed text-white/[0.07] [mask-image:radial-gradient(circle_at_50%_50%,transparent_12%,#000_70%)]"
        >
          {code.slice(0, 5000)}
        </pre>
      )}
      <motion.div
        aria-hidden="true"
        className="absolute top-0 left-1/2 h-1/2 w-px origin-top bg-gradient-to-b from-transparent via-accent/60 to-white"
        style={{ boxShadow: '0 0 26px 3px color-mix(in oklab, var(--accent) 55%, transparent)' }}
        initial={{ scaleY: 0 }}
        animate={{ scaleY: 1, opacity: isWorking ? [0.75, 1, 0.75] : 0.2 }}
        transition={{ scaleY: { duration: 0.9, ease: [0.16, 1, 0.3, 1] }, opacity: { duration: 2.2, repeat: isWorking ? Infinity : 0 } }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0"
        style={{ background: 'radial-gradient(38% 34% at 50% 50%, color-mix(in oklab, var(--accent) 20%, transparent), transparent)' }}
      />
      <div className="absolute inset-0 grid place-items-center">
        <div className="flex translate-y-[30px] flex-col items-center gap-6">
          <motion.div animate={isWorking ? { y: [0, -7, 0] } : { y: 0 }} transition={{ duration: 3, repeat: isWorking ? Infinity : 0, ease: 'easeInOut' }}>
            <LogoMark className="size-20 drop-shadow-[0_0_30px_var(--accent)]" />
          </motion.div>
          <AnimatePresence mode="wait">
            <motion.p
              key={status}
              initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: -10, filter: 'blur(6px)' }}
              className={`font-pixel text-xl ${status === 'error' ? 'text-danger' : 'text-ink'}`}
            >
              {STAGE_TEXT[status]}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
