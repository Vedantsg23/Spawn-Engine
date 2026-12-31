'use client';

import { useEffect, useState, type ReactNode } from 'react';

interface ConfirmButtonProps {
  children: ReactNode;
  /** Null when nothing gets lost, so one click is enough. */
  confirmLabel: string | null;
  title: string;
  disabled?: boolean;
  onConfirm: () => void;
}

/** Asks for a second click, because the action throws the current game away. */
export function ConfirmButton({ children, confirmLabel, title, disabled, onConfirm }: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (!armed && confirmLabel !== null) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
      className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        armed ? 'bg-danger text-obsidian' : 'text-soft hover:bg-white/[0.08] hover:text-white'
      }`}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}
