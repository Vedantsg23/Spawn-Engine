'use client';

import Link from 'next/link';
import { useState } from 'react';
import { signIn, signOut, useAccountStore } from '@/lib/account';

/** Sign-in button, or who is signed in and what they have left today. Empty when login is off. */
export function AccountMenu() {
  const account = useAccountStore((state) => state.account);
  const [error, setError] = useState<string | null>(null);
  if (account?.mode !== 'login') return null;

  const attempt = (action: () => Promise<void>): void => {
    setError(null);
    action().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  const { user } = account;
  return (
    <div className="flex h-9 items-center gap-3 text-[13px] whitespace-nowrap">
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
      {user ? (
        <>
          {user.invited && (
            <Link href="/games" className="rounded-lg px-2.5 py-1.5 font-medium text-soft transition-colors hover:bg-white/[0.08] hover:text-white">
              My Games
            </Link>
          )}
          {user.invited && (
            <span className="text-soft tabular-nums max-sm:hidden" title="Resets at midnight UTC">
              {user.usage.buildsLeft} of {user.usage.buildsPerDay} builds left today
            </span>
          )}
          {/* A plain img, because avatars come from GitHub's own image servers. */}
          {user.image && <img src={user.image} alt={`@${user.login}`} title={`@${user.login}`} width={28} height={28} className="size-7 rounded-full" />}
          <button
            type="button"
            onClick={() => attempt(signOut)}
            className="rounded-lg px-2.5 py-1.5 font-medium text-soft transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            Sign out
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => attempt(() => signIn())}
          className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium transition-colors hover:bg-white/[0.08]"
        >
          Sign in
        </button>
      )}
    </div>
  );
}
