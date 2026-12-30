'use client';

import { useEffect, useRef } from 'react';
import { useStudioStore } from '@/lib/store';

function lineColor(text: string): string {
  if (/\berror\b|\[error\]|failed/i.test(text)) return 'text-danger';
  if (text.startsWith('$ ')) return 'text-white';
  if (/hmr|page reload|ready|compiled|exit code 0/i.test(text)) return 'text-emerald';
  if (/^\[[\w-]+\]/.test(text)) return 'text-accent';
  return 'text-soft';
}

export function TerminalView() {
  const logs = useStudioStore((state) => state.logs);
  const view = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    if (view.current && pinned.current) view.current.scrollTop = view.current.scrollHeight;
  }, [logs]);
  return (
    <div
      ref={view}
      role="log"
      aria-label="Terminal output"
      tabIndex={0}
      onScroll={({ currentTarget: element }) => {
        pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
      }}
      className="h-full overflow-auto bg-[#0d1014] p-4 font-mono text-[12.5px] leading-[1.7]"
    >
      {logs.length === 0 && <p className="text-faint">Output from the agent and the preview server shows up here.</p>}
      {logs.map((line) => (
        <div key={line.id} className={`min-h-[1.7em] break-words whitespace-pre-wrap ${lineColor(line.text)}`}>
          {line.text}
        </div>
      ))}
      <span className="inline-block h-4 w-2 animate-pulse bg-accent align-middle" aria-hidden="true" />
    </div>
  );
}
