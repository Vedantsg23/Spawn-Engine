'use client';

import { Check, Copy, ExternalLink, Share2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { setShared, shareUrl } from '@/lib/games-client';

interface ShareButtonProps {
  gameId: string;
  shareId: string | null;
  onChange: (shareId: string | null) => void;
  disabled?: boolean;
  title?: string;
}

/** Turns a game's public link on and off, and copies it. */
export function ShareButton({ gameId, shareId, onChange, disabled, title = 'Share this game' }: ShareButtonProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent | FocusEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    // A click into the game does not reach this page, but it does take the focus away.
    const onBlur = (): void => {
      if (document.activeElement?.tagName === 'IFRAME') setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const change = async (shared: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onChange(await setShared(gameId, shared));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  const copy = (link: string): void => {
    navigator.clipboard.writeText(link).then(
      () => setCopied(true),
      () => setError('Your browser did not allow copying. Select the link and copy it.'),
    );
  };

  const link = shareId ? shareUrl(shareId) : null;
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        title={title}
        onClick={() => {
          setError(null);
          setOpen(!open);
        }}
        className="flex h-[34px] items-center gap-2 rounded-[9px] px-3 text-[13.5px] font-medium whitespace-nowrap text-soft transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Share2 className={`size-4 ${shareId ? 'text-accent' : ''}`} aria-hidden="true" />
        {shareId ? 'Shared' : 'Share'}
      </button>
      {open && !disabled && (
        <div id={panelId} role="group" aria-label="Share link" className="absolute top-full right-0 z-30 mt-2 w-[min(320px,calc(100vw-32px))] rounded-2xl border border-line bg-raised p-4 text-left shadow-2xl">
          {link ? (
            <>
              <p className="text-[13.5px] leading-relaxed text-soft">Anyone with this link can play, without signing in. It always opens the latest version that works.</p>
              <div className="mt-3 flex items-center gap-1 rounded-xl border border-line bg-obsidian p-1 pl-3">
                <input readOnly aria-label="Link" value={link} onFocus={(event) => event.target.select()} className="min-w-0 flex-1 truncate bg-transparent text-[13px] text-ink outline-none" />
                <button type="button" className="icon-button" aria-label={copied ? 'Copied' : 'Copy link'} title={copied ? 'Copied' : 'Copy link'} onClick={() => copy(link)}>
                  {copied ? <Check className="size-4 text-emerald" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
                </button>
                <a href={link} target="_blank" rel="noreferrer" className="icon-button" aria-label="Open the link" title="Open the link">
                  <ExternalLink className="size-4" aria-hidden="true" />
                </a>
              </div>
              <button type="button" disabled={busy} onClick={() => void change(false)} className="mt-3 text-[13px] font-medium text-danger hover:underline disabled:opacity-50">
                {busy ? 'Stopping' : 'Stop sharing'}
              </button>
            </>
          ) : (
            <>
              <p className="text-[13.5px] leading-relaxed text-soft">Make a link that anyone can open to play. They cannot change your game or see your chat, and you can turn the link off again.</p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void change(true)}
                className="mt-3 h-9 w-full rounded-xl bg-accent text-[14px] font-semibold text-obsidian transition-[filter] hover:brightness-110 disabled:opacity-60"
              >
                {busy ? 'Making the link' : 'Create link'}
              </button>
            </>
          )}
          {error && (
            <p role="alert" className="mt-3 text-[13px] break-words text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
