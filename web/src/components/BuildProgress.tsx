'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Check, X } from 'lucide-react';
import { useStudioStore } from '@/lib/store';
import type { BuildStep } from '@/lib/types';

function StepIcon({ step }: { step: BuildStep }) {
  if (step.state === 'done') {
    return (
      <motion.span
        initial={{ scale: 0.3 }}
        animate={{ scale: 1 }}
        transition={{ type: 'spring', stiffness: 480, damping: 20 }}
        className="grid size-5 place-items-center rounded-full bg-accent text-obsidian"
      >
        <Check className="size-3" strokeWidth={3.5} aria-hidden="true" />
      </motion.span>
    );
  }
  if (step.state === 'error') {
    return (
      <span className="grid size-5 place-items-center rounded-full bg-danger text-obsidian">
        <X className="size-3" strokeWidth={3.5} aria-hidden="true" />
      </span>
    );
  }
  if (step.state === 'active') {
    return (
      <span className="relative grid size-5 place-items-center">
        <span className="absolute inset-0 animate-ping rounded-full bg-accent/35" />
        <span className="size-5 animate-spin rounded-full border-2 border-accent/25 border-t-accent" />
      </span>
    );
  }
  return <span className="size-5 rounded-full border border-white/15" />;
}

const STATE_TEXT = { pending: 'waiting', active: 'in progress', done: 'done', error: 'failed' } as const;

/** Steps of the current build. Folds down to its bar once the game is live. */
export function BuildProgress() {
  const steps = useStudioStore((state) => state.buildSteps);
  const isStreaming = useStudioStore((state) => state.isStreaming);
  const done = steps.filter((step) => step.state === 'done').length;
  const active = steps.some((step) => step.state === 'active');
  const failed = steps.some((step) => step.state === 'error');
  const isLive = steps.at(-1)?.state === 'done' && !isStreaming && !failed;
  const progress = Math.min(1, (done + (active ? 0.5 : 0)) / steps.length);
  const now = steps.find((step) => step.state === 'error' || step.state === 'active');
  const summary = failed ? `Failed: ${now?.label ?? ''}` : isLive ? 'Live' : (now?.label ?? 'Paused');

  return (
    <section aria-label="Build progress" className="border-b border-line px-4 py-3.5">
      <div className="flex items-baseline justify-between text-[13px]">
        <span role="status" className={failed ? 'font-medium text-danger' : 'font-medium text-ink'}>
          {summary}
        </span>
        <span className="font-mono text-faint tabular-nums">{Math.round(progress * 100)}%</span>
      </div>
      <div className="relative mt-2.5 h-1 rounded-full bg-white/[0.07]">
        <motion.div
          className={`absolute inset-y-0 left-0 rounded-full ${failed ? 'bg-danger' : 'bg-accent'}`}
          style={{ boxShadow: failed ? 'none' : '0 0 16px 1px color-mix(in oklab, var(--accent) 65%, transparent)' }}
          initial={false}
          animate={{ width: `${progress * 100}%` }}
          transition={{ type: 'spring', stiffness: 70, damping: 18 }}
        >
          {active && <span className="absolute top-1/2 right-0 size-2.5 translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_14px_3px_var(--accent)]" />}
        </motion.div>
      </div>
      <AnimatePresence initial={false}>
        {!isLive && (
          <motion.ol
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            {steps.map((step, index) => (
              <motion.li
                key={step.id}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.1 + index * 0.06 }}
                className={`flex items-center gap-3 text-[13.5px] ${index === 0 ? 'pt-4' : 'pt-2.5'}`}
              >
                <StepIcon step={step} />
                <span className={step.state === 'active' ? 'shimmer' : step.state === 'pending' ? 'text-faint' : 'text-soft'}>
                  {step.label}
                </span>
                <span className="sr-only">{STATE_TEXT[step.state]}</span>
              </motion.li>
            ))}
          </motion.ol>
        )}
      </AnimatePresence>
    </section>
  );
}
