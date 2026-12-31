'use client';

import { Pencil, Play, Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { describeBlock, refreshAccount, signIn, useAccountStore } from '@/lib/account';
import { deleteGame, fetchGames, renameGame } from '@/lib/games-client';
import { forgetGame } from '@/lib/studio-client';
import type { SavedGame } from '@/lib/types';
import { AccountMenu } from './AccountMenu';
import { ConfirmButton } from './ConfirmButton';
import { Wordmark } from './Logo';
import { ShareButton } from './ShareButton';

const describe = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Every game the signed-in person has built, to play, change, share or delete. */
export function MyGames() {
  const account = useAccountStore((state) => state.account);
  const [games, setGames] = useState<SavedGame[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const user = account?.mode === 'login' ? account.user : null;
  const canList = user?.invited === true;

  useEffect(() => {
    void refreshAccount().then((answer) => {
      if (!answer) setError('Could not reach the server. Reload the page to try again.');
    });
  }, []);
  useEffect(() => {
    if (!canList) return;
    const abort = new AbortController();
    fetchGames(abort.signal).then(setGames, (reason: unknown) => {
      if (!abort.signal.aborted) setError(describe(reason));
    });
    return () => abort.abort();
  }, [canList]);

  const change = (id: string, patch: Partial<SavedGame>): void =>
    setGames((list) => list?.map((game) => (game.id === id ? { ...game, ...patch } : game)) ?? null);
  const remove = (id: string): void => {
    setError(null);
    deleteGame(id).then(
      () => {
        forgetGame(id);
        setGames((list) => list?.filter((game) => game.id !== id) ?? null);
      },
      (reason: unknown) => setError(describe(reason)),
    );
  };

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[920px] flex-col px-5 pb-16 sm:px-8">
      <header className="flex items-center justify-between gap-3 py-5">
        <Link href="/" aria-label="SpawnEngine home" className="rounded-lg">
          <Wordmark compact />
        </Link>
        <AccountMenu />
      </header>
      <div className="mt-8 flex items-center justify-between gap-4">
        <h1 className="headline pb-1 text-[clamp(1.9rem,4vw,2.6rem)] font-medium tracking-[-0.04em]">My Games</h1>
        <Link href="/" className="flex h-10 items-center gap-2 rounded-xl bg-accent pr-4 pl-3 text-[14.5px] font-semibold text-obsidian transition-[filter] hover:brightness-110">
          <Plus className="size-4" aria-hidden="true" /> New Game
        </Link>
      </div>
      {error && (
        <p role="alert" className="mt-5 rounded-xl border border-danger/30 bg-danger/[0.08] px-4 py-3 text-[14px] text-[#ffc2ca]">
          {error}
        </p>
      )}
      <div className="mt-6">
        {account?.mode === 'login' && !user ? (
          <Notice text="Sign in to see the games you have built.">
            <button
              type="button"
              onClick={() => void signIn().catch((reason: unknown) => setError(describe(reason)))}
              className="h-10 rounded-xl bg-[#e9eef3] px-4 text-[14.5px] font-medium text-obsidian transition-colors hover:bg-white"
            >
              Sign in with GitHub
            </button>
          </Notice>
        ) : account?.mode === 'open' ? (
          <Notice text="This studio has no sign-in, so games are not saved here. Use Export Game in the studio to keep one." />
        ) : account && !canList ? (
          <Notice text={describeBlock(account) ?? 'Your games cannot be shown right now.'} />
        ) : games ? (
          games.length > 0 ? (
            <ul className="flex flex-col gap-2.5">
              {games.map((game) => (
                <GameRow key={game.id} game={game} onChange={(patch) => change(game.id, patch)} onDelete={() => remove(game.id)} />
              ))}
            </ul>
          ) : (
            <Notice text="No games yet. Describe one and it will be saved here by itself." />
          )
        ) : (
          !error && <p className="shimmer py-10 text-center text-[15px]">Loading your games</p>
        )}
      </div>
    </main>
  );
}

function Notice({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="panel flex flex-col items-center gap-4 px-6 py-12 text-center">
      <p className="max-w-md text-[15px] leading-relaxed text-soft">{text}</p>
      {children}
    </div>
  );
}

interface GameRowProps {
  game: SavedGame;
  onChange: (patch: Partial<SavedGame>) => void;
  onDelete: () => void;
}

function GameRow({ game, onChange, onDelete }: GameRowProps) {
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rename = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get('title')).trim();
    setRenaming(false);
    setError(null);
    if (!title || title === game.title) return;
    renameGame(game.id, title).then((saved) => onChange({ title: saved }), (reason: unknown) => setError(describe(reason)));
  };

  return (
    <li className="panel flex items-center gap-4 p-4 max-sm:flex-col max-sm:items-stretch">
      <div className="min-w-0 flex-1">
        {renaming ? (
          <form onSubmit={rename} className="flex items-center gap-2">
            <input
              name="title"
              aria-label="Name"
              defaultValue={game.title}
              maxLength={60}
              autoFocus
              onFocus={(event) => event.target.select()}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setRenaming(false);
              }}
              className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-obsidian px-2.5 text-[15px] outline-none focus:border-accent/55"
            />
            <button type="submit" className="h-8 rounded-lg bg-white/10 px-3 text-[13px] font-medium hover:bg-white/20">
              Save
            </button>
          </form>
        ) : (
          <div className="flex items-center gap-1">
            <h2 className="min-w-0 truncate text-[16px] font-medium">{game.title}</h2>
            <button type="button" aria-label={`Rename ${game.title}`} title="Rename" onClick={() => setRenaming(true)} className="icon-button !size-7 shrink-0">
              <Pencil className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
        {game.prompt && <p className="mt-0.5 line-clamp-2 text-[13.5px] leading-relaxed text-soft">{game.prompt}</p>}
        <p className="mt-1 text-[12.5px] text-faint">
          {!game.playable && 'Not finished. '}
          Last changed {new Date(game.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-[13px] text-danger">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1 max-sm:justify-end">
        <ConfirmButton title="Delete this game and its link for good" confirmLabel="Delete for good?" onConfirm={onDelete}>
          Delete
        </ConfirmButton>
        <ShareButton
          gameId={game.id}
          shareId={game.shareId}
          onChange={(shareId) => onChange({ shareId })}
          disabled={!game.playable}
          title={game.playable ? undefined : 'Finish this game to share it'}
        />
        <Link
          href={`/?game=${encodeURIComponent(game.id)}`}
          className="ml-1 flex h-[34px] items-center gap-2 rounded-[9px] bg-[#e9eef3] px-3.5 text-[13.5px] font-medium text-obsidian transition-colors hover:bg-white"
        >
          <Play className="size-3.5 fill-current" aria-hidden="true" /> Open
        </Link>
      </div>
    </li>
  );
}
