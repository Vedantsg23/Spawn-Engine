'use client';

import { useStudioStore } from '@/lib/store';
import type { SandboxStatus } from '@/lib/types';

const LABELS: Record<SandboxStatus, string> = {
  idle: 'Idle',
  provisioning: 'Provisioning',
  scaffolding: 'Scaffolding',
  building: 'Building',
  starting: 'Starting',
  running: 'Live',
  error: 'Error',
};

/** Says what is really running: a Daytona sandbox or the in-memory one, and which model. */
export function StatusBadge() {
  const status = useStudioStore((state) => state.status);
  const sandbox = useStudioStore((state) => state.sandbox);
  const color = status === 'error' ? 'bg-danger' : status === 'idle' ? 'bg-faint' : status === 'running' ? 'bg-emerald' : 'bg-accent';
  const isBusy = !['idle', 'error', 'running'].includes(status);
  return (
    <div className="flex h-8 items-center gap-2 rounded-lg border border-line bg-white/[0.03] px-2.5 text-[13px] whitespace-nowrap">
      <span className="relative flex size-2">
        {(isBusy || status === 'running') && <span className={`absolute inset-0 animate-ping rounded-full opacity-60 ${color}`} />}
        <span className={`relative size-2 rounded-full ${color}`} />
      </span>
      <span className="font-medium">{LABELS[status]}</span>
      {sandbox && (
        <span className="text-faint max-md:hidden" title={sandbox.id}>
          {sandbox.mode === 'daytona' ? 'Daytona sandbox' : 'Mock sandbox'}, {sandbox.model ?? 'demo agent'}
        </span>
      )}
    </div>
  );
}
