'use client';

import { motion, useReducedMotion, type Variants } from 'framer-motion';
import { ArrowUp, CornerDownLeft } from 'lucide-react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { describeBlock, refreshAccount, signIn, takeSavedPrompt, useAccountStore } from '@/lib/account';
import { STARTERS, type Starter } from '@/lib/starters';
import { useStudioStore } from '@/lib/store';
import { AccountMenu } from './AccountMenu';
import { Wordmark } from './Logo';

const HeroDiorama = dynamic(() => import('./HeroDiorama'), { ssr: false });

const CYCLE_MS = 5200;
const EASE = [0.16, 1, 0.3, 1] as const;

const container: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: 0.08, delayChildren: 0.35 } },
};
const rise: Variants = {
  hidden: { opacity: 0, y: 22, filter: 'blur(10px)' },
  shown: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.9, ease: EASE } },
};

const IDEAS = [
  'a hoverboard race through a canyon at sunset',
  'a lighthouse keeper who fights off sea monsters',
  'a tiny robot that stacks crates to reach the moon',
  'a snowball fight on a floating iceberg',
];

/** Types example ideas into the empty prompt box, one after another. */
function useTypedIdea(paused: boolean): string {
  const [text, setText] = useState('');
  useEffect(() => {
    if (paused) return;
    let idea = 0;
    let length = 0;
    let direction = 1;
    let timer: ReturnType<typeof setTimeout>;
    const tick = (): void => {
      const full = IDEAS[idea] ?? '';
      length += direction;
      setText(full.slice(0, length));
      let wait = direction > 0 ? 42 : 16;
      if (length === full.length) {
        direction = -1;
        wait = 2400;
      } else if (length === 0) {
        direction = 1;
        idea = (idea + 1) % IDEAS.length;
        wait = 350;
      }
      timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 1500);
    return () => clearTimeout(timer);
  }, [paused]);
  return text;
}

function readTypedPrompt(): string {
  if (typeof document === 'undefined') return '';
  const box = document.getElementById('prompt');
  return box instanceof HTMLTextAreaElement ? box.value : '';
}

export function LandingHero() {
  const start = useStudioStore((state) => state.start);
  const reducedMotion = useReducedMotion() ?? false;
  const [prompt, setPrompt] = useState('');
  // Read before React takes over the page and empties the box, so text typed on a slow connection is kept.
  const [typedEarly] = useState(readTypedPrompt);
  const [current, setCurrent] = useState(0);
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const account = useAccountStore((state) => state.account);
  const [signInError, setSignInError] = useState<string | null>(null);
  const openError = useStudioStore((state) => state.openError);
  const notice = signInError ?? openError ?? describeBlock(account);
  const needsSignIn = account?.mode === 'login' && account.user === null;
  const pulse = useRef(0);
  const gap = useRef<HTMLDivElement>(null);
  const starter = STARTERS[current] ?? STARTERS[0]!;
  const idea = useTypedIdea(prompt !== '' || reducedMotion);

  // Coming back from GitHub: put the prompt back, and say so if sign-in did not work.
  useEffect(() => {
    const saved = typedEarly || takeSavedPrompt();
    if (saved) setPrompt(saved);
    if (new URLSearchParams(window.location.search).get('signin') !== 'failed') return;
    setSignInError('GitHub sign-in did not finish. Try again.');
    window.history.replaceState(null, '', '/');
  }, [typedEarly]);

  useEffect(() => {
    if (held || reducedMotion || leaving) return;
    const timer = setInterval(() => setCurrent((index) => (index + 1) % STARTERS.length), CYCLE_MS);
    return () => clearInterval(timer);
  }, [held, reducedMotion, leaving]);

  useEffect(() => {
    document.documentElement.style.setProperty('--accent', starter.accent);
  }, [starter.accent]);

  const launch = async (text: string): Promise<void> => {
    const value = text.trim();
    if (!value || leaving) return;
    setLeaving(true);
    setSignInError(null);
    // Asks again only if the first answer has not arrived yet.
    const current = account ?? (await refreshAccount());
    if (current?.mode === 'login' && !current.user) {
      await signIn(value).catch((error: unknown) => {
        setSignInError(error instanceof Error ? error.message : String(error));
        setLeaving(false);
      });
      return;
    }
    if (describeBlock(current)) return setLeaving(false);
    pulse.current = 6;
    setTimeout(() => start(value), reducedMotion ? 0 : 520);
  };

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void launch(prompt);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void launch(prompt);
    }
  };
  const hold = (index: number): void => {
    // The page moves as it leaves, which can slide another card under the pointer.
    if (leaving) return;
    setHeld(true);
    if (index !== current) pulse.current = Math.max(pulse.current, 1);
    setCurrent(index);
  };

  return (
    <motion.main
      className="relative isolate flex min-h-dvh flex-col overflow-hidden"
      exit={{ opacity: 0, scale: 1.05, filter: 'blur(12px)', transition: { duration: 0.45, ease: 'easeIn' } }}
    >
      <div className="beam-fallback absolute inset-0 -z-10">
        <div className="absolute inset-0">
          <HeroDiorama world={starter.id} accent={starter.accent} pulse={pulse} anchor={gap} reducedMotion={reducedMotion} />
        </div>
      </div>

      <motion.header
        className="mx-auto flex w-full max-w-[1240px] items-center justify-between px-5 py-5 sm:px-8"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1, delay: 0.2 }}
      >
        <Wordmark />
        <div className="flex items-center gap-3">
          <AccountMenu />
          <a
            href="https://github.com/Vedantsg23/Spawn-Engine"
            target="_blank"
            rel="noreferrer"
            className="rounded-lg bg-[#e9eef3] px-3.5 py-2 text-sm font-medium text-obsidian transition-colors hover:bg-white"
          >
            View source
          </a>
        </div>
      </motion.header>

      <motion.div
        variants={container}
        initial="hidden"
        animate="shown"
        className="mx-auto flex w-full max-w-[1240px] flex-1 flex-col items-center px-5 pt-[clamp(1rem,4.5vh,3.5rem)] pb-6 sm:px-8"
      >
        <h1 className="text-center text-[clamp(2.5rem,6.1vw,5.1rem)] leading-[1.02] font-medium tracking-[-0.055em] text-balance">
          <motion.span variants={rise} className="headline block pb-1">
            Describe a game.
          </motion.span>
          <motion.span variants={rise} className="block pb-1">
            <span className="headline">Watch it </span>
            <span className="spawn-word">spawn.</span>
          </motion.span>
        </h1>
        <motion.p variants={rise} className="mt-4 max-w-[34rem] text-center text-[clamp(1rem,1.35vw,1.15rem)] leading-relaxed text-soft">
          An AI agent writes your 3D browser game, runs it in its own sandbox and hands you a live preview to play.
        </motion.p>

        <motion.form variants={rise} onSubmit={onSubmit} className="orbit mt-7 w-full max-w-[660px]">
          <div className="glass relative rounded-[20px] border-transparent p-3">
            <label htmlFor="prompt" className="sr-only">
              Describe the game you want to build
            </label>
            <textarea
              id="prompt"
              value={prompt}
              rows={2}
              maxLength={8000}
              autoFocus
              onChange={(event) => {
                setPrompt(event.target.value);
                pulse.current = Math.min(pulse.current + 0.35, 1.5);
              }}
              onKeyDown={onKeyDown}
              className="block max-h-44 w-full resize-none bg-transparent px-2.5 pt-1.5 text-[17px] leading-relaxed text-ink outline-none field-sizing-content"
            />
            {prompt === '' && (
              <p aria-hidden="true" className="pointer-events-none absolute top-[18px] right-6 left-[22px] truncate text-[17px] leading-relaxed text-faint">
                {reducedMotion ? 'Describe any 3D game' : `Build ${idea}`}
                {!reducedMotion && <span className="ml-0.5 inline-block h-[1.05em] w-[2px] animate-pulse bg-accent align-[-0.16em]" />}
              </p>
            )}
            <div className="mt-1 flex items-center justify-between pl-2.5">
              <span className="flex items-center gap-1.5 text-[13px] text-faint">
                <CornerDownLeft className="size-3.5" aria-hidden="true" /> Enter to build
              </span>
              <button
                type="submit"
                disabled={prompt.trim() === '' || leaving}
                className="flex h-10 items-center gap-2 rounded-xl bg-accent pr-3 pl-4 text-[15px] font-semibold text-obsidian transition-[filter,opacity] hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-faint"
              >
                {needsSignIn ? 'Sign in to spawn' : 'Spawn game'} <ArrowUp className="size-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </motion.form>
        {notice && (
          <p role="alert" className="glass mt-3 max-w-[660px] rounded-xl px-4 py-2.5 text-center text-[14px] text-[#ffc2ca]">
            {notice}
          </p>
        )}

        {/* Room for the central island, which the scene places in this gap. */}
        <div ref={gap} aria-hidden="true" className="min-h-[clamp(14rem,31vh,24rem)] flex-1" />

        <motion.div variants={container} className="grid w-full grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
          {STARTERS.map((item, index) => (
            <StarterChip
              key={item.id}
              starter={item}
              selected={index === current}
              cycling={!held && !reducedMotion}
              onHold={() => hold(index)}
              onRelease={() => setHeld(false)}
              onPick={() => {
                hold(index);
                setPrompt(item.prompt);
                void launch(item.prompt);
              }}
            />
          ))}
        </motion.div>
      </motion.div>
    </motion.main>
  );
}

interface StarterChipProps {
  starter: Starter;
  selected: boolean;
  cycling: boolean;
  onHold: () => void;
  onRelease: () => void;
  onPick: () => void;
}

function StarterChip({ starter, selected, cycling, onHold, onRelease, onPick }: StarterChipProps) {
  return (
    <motion.button
      type="button"
      variants={rise}
      whileHover={{ y: -5 }}
      whileTap={{ scale: 0.975 }}
      onPointerEnter={onHold}
      onPointerLeave={onRelease}
      onFocus={onHold}
      onBlur={onRelease}
      onClick={onPick}
      style={{ borderColor: selected ? `color-mix(in oklab, ${starter.accent} 60%, transparent)` : undefined }}
      className="glass group relative flex items-center gap-3 overflow-hidden rounded-2xl p-2 text-left transition-[border-color] duration-500 max-sm:flex-col max-sm:items-stretch"
    >
      <span className="relative block aspect-[16/10] w-[104px] shrink-0 overflow-hidden rounded-[10px] bg-surface max-sm:w-full">
        <Image
          src={starter.image}
          alt=""
          fill
          sizes="(max-width: 640px) 45vw, 104px"
          className="object-cover transition-transform duration-700 group-hover:scale-110"
        />
      </span>
      <span className="min-w-0 pr-1 max-sm:px-1 max-sm:pb-1">
        <span className="block text-[14.5px] leading-tight font-medium text-ink">{starter.title}</span>
        <span className="mt-1 block text-[13px] leading-snug text-soft">{starter.hook}</span>
      </span>
      {selected && cycling && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[2px] origin-left"
          style={{ background: starter.accent }}
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: CYCLE_MS / 1000, ease: 'linear' }}
        />
      )}
    </motion.button>
  );
}
