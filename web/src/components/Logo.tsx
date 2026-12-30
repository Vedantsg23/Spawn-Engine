export function LogoMark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <path d="M16 2v11" stroke="var(--accent)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M16 13.5 26 19l-10 5.5L6 19z" fill="var(--accent)" />
      <path d="M6 19l10 5.5V30L6 24.5z" fill="var(--accent)" opacity=".5" />
      <path d="M26 19l-10 5.5V30l10-5.5z" fill="var(--accent)" opacity=".28" />
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
      <LogoMark />
      <span className={compact ? 'max-[430px]:sr-only' : undefined}>SpawnEngine</span>
    </span>
  );
}
