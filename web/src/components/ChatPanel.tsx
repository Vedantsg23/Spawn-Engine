'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp, ChevronRight, CircleAlert, FilePen, FileSearch, LoaderCircle, Plus, RotateCcw, Square, SquareTerminal } from 'lucide-react';
import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useAccountStore } from '@/lib/account';
import { newGame, resetSandbox, sendPrompt, stopRun } from '@/lib/studio-client';
import { useStudioStore } from '@/lib/store';
import type { ChatMessage, ToolCallEvent } from '@/lib/types';
import { CodeBlock } from './CodeBlock';
import { ConfirmButton } from './ConfirmButton';
import { RichText } from './RichText';


export function ChatPanel() {
  const messages = useStudioStore((state) => state.messages);
  const isStreaming = useStudioStore((state) => state.isStreaming);
  const isSaved = useAccountStore((state) => state.account?.mode === 'login');
  const isOpening = useStudioStore((state) => state.sandbox === null && state.status === 'starting');
  const hasSandbox = useStudioStore((state) => state.sandbox !== null);
  const canJump = useStudioStore((state) => state.files.some((file) => file.path === 'src/game/main.ts' && /\bjump:/.test(file.content)));
  const followUps = [canJump ? 'Make the jump higher' : 'Slow it down', 'Speed it up', 'Give it a sunset sky'];
  const feed = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  // Follow the stream, unless the person has scrolled up to read.
  useEffect(() => {
    const element = feed.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  const send = (text: string): void => {
    pinned.current = true;
    void sendPrompt(text);
  };

  return (
    <section aria-label="Chat" className="flex min-h-0 flex-1 flex-col">
      <div
        ref={feed}
        onScroll={({ currentTarget: element }) => {
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 60;
        }}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-5"
      >
        {isOpening && <p className="shimmer text-[14.5px]">Opening your game</p>}
        {messages.length === 0 && !isOpening && (
          <p className="text-[14.5px] leading-relaxed text-soft">
            Describe the game you want, or ask for a change to this one.
          </p>
        )}
        {messages.map((message, index) => (
          <Message key={message.id} message={message} streaming={isStreaming && index === messages.length - 1} />
        ))}
      </div>
      <div className="border-t border-line p-3">
        {!isStreaming && messages.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {followUps.map((text) => (
              <button
                key={text}
                type="button"
                onClick={() => send(text)}
                className="rounded-full border border-line px-3 py-1 text-[13px] text-soft transition-colors hover:border-accent/50 hover:text-white"
              >
                {text}
              </button>
            ))}
          </div>
        )}
        <Composer streaming={isStreaming} disabled={isOpening} onSend={send} />
        <div className="mt-2 flex items-center justify-between">
          <ConfirmButton
            title={isSaved ? 'Start a new game. This one stays in My Games' : 'Delete this game and start a new one'}
            confirmLabel={!isSaved ? 'Discard this game?' : isStreaming ? 'Stop this build?' : null}
            onConfirm={newGame}
          >
            <Plus className="size-4" aria-hidden="true" /> New Game
          </ConfirmButton>
          <ConfirmButton
            title={isSaved ? 'Delete this game and its link, and start again from a clean sandbox' : 'Replace the sandbox with a clean one'}
            confirmLabel={isSaved ? 'Delete this game?' : 'Erase all files?'}
            disabled={!hasSandbox}
            onConfirm={() => void resetSandbox()}
          >
            <RotateCcw className="size-3.5" aria-hidden="true" /> Reset Sandbox
          </ConfirmButton>
        </div>
      </div>
    </section>
  );
}

function Composer({ streaming, disabled, onSend }: { streaming: boolean; disabled: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  const submit = (): void => {
    if (streaming || disabled || text.trim() === '') return;
    onSend(text.trim());
    setText('');
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex items-end gap-2 rounded-2xl border border-line bg-white/[0.04] p-2 transition-colors focus-within:border-accent/55"
    >
      <label htmlFor="follow-up" className="sr-only">
        Ask for a change
      </label>
      <textarea
        id="follow-up"
        rows={1}
        value={text}
        maxLength={8000}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={streaming ? 'Building your game' : 'Ask for a change'}
        className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] leading-6 text-ink outline-none field-sizing-content placeholder:text-faint"
      />
      {streaming ? (
        <button
          type="button"
          onClick={() => void stopRun()}
          aria-label="Stop"
          title="Stop"
          className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 text-white transition-colors hover:bg-white/20"
        >
          <Square className="size-3.5 fill-current" aria-hidden="true" />
        </button>
      ) : (
        <button
          type="submit"
          aria-label="Send"
          title="Send"
          disabled={disabled || text.trim() === ''}
          className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-obsidian transition-[filter] hover:brightness-110 disabled:cursor-not-allowed disabled:bg-white/[0.07] disabled:text-faint"
        >
          <ArrowUp className="size-4.5" aria-hidden="true" />
        </button>
      )}
    </form>
  );
}

const Message = memo(function Message({ message, streaming }: { message: ChatMessage; streaming: boolean }) {
  if (message.role === 'user') {
    const text = message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
    return (
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex justify-end">
        <p className="max-w-[88%] rounded-2xl rounded-br-md bg-white/[0.09] px-3.5 py-2.5 text-[14.5px] leading-relaxed break-words whitespace-pre-wrap">
          {text}
        </p>
      </motion.div>
    );
  }
  const last = message.parts.at(-1);
  const isWaiting = streaming && !(last?.type === 'tool' && last.call.status === 'running');
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-3 text-[14.5px] leading-relaxed text-[#d5dde5]">
      {message.parts.map((part, index) =>
        part.type === 'text' ? <RichText key={index} text={part.text} /> : <ToolCard key={part.call.id} call={part.call} />,
      )}
      {isWaiting && (
        <span role="status" aria-label="Working" className="flex h-5 items-center gap-1.5">
          {[0, 1, 2].map((dot) => (
            <motion.span
              key={dot}
              className="size-1.5 rounded-full bg-accent"
              animate={{ opacity: [0.25, 1, 0.25], y: [0, -3, 0] }}
              transition={{ duration: 1, repeat: Infinity, delay: dot * 0.14 }}
            />
          ))}
        </span>
      )}
      {message.error && (
        <p role="alert" className="flex gap-2.5 rounded-xl border border-danger/30 bg-danger/[0.08] px-3 py-2.5 text-[13.5px] text-[#ffc2ca]">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
          <span className="min-w-0 break-words">{message.error}</span>
        </p>
      )}
    </motion.div>
  );
});

const TOOLS = {
  write_file: { icon: FilePen, running: 'Writing', done: 'Wrote', error: 'Could not write' },
  read_file: { icon: FileSearch, running: 'Reading', done: 'Read', error: 'Could not read' },
  run_command: { icon: SquareTerminal, running: 'Running command', done: 'Ran command', error: 'Command failed' },
} as const;

function ToolCard({ call }: { call: ToolCallEvent }) {
  const [open, setOpen] = useState(false);
  const tool = TOOLS[call.name];
  const Icon = call.status === 'running' ? LoaderCircle : call.status === 'error' ? CircleAlert : tool.icon;
  const subject = call.path ?? call.command;
  const hasDetails = call.content !== undefined || call.output !== undefined;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className={`overflow-hidden rounded-xl border bg-white/[0.025] transition-colors ${call.status === 'running' ? 'border-accent/35' : 'border-line'}`}
    >
      <button
        type="button"
        aria-expanded={open}
        disabled={!hasDetails}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13.5px] transition-colors enabled:hover:bg-white/[0.04]"
      >
        <Icon
          aria-hidden="true"
          className={`size-4 shrink-0 ${call.status === 'running' ? 'animate-spin text-accent' : call.status === 'error' ? 'text-danger' : 'text-accent'}`}
        />
        <span className="min-w-0 flex-1 truncate">
          <span className={call.status === 'running' ? 'shimmer' : 'text-soft'}>{tool[call.status]}</span>
          {subject && <code className="ml-1.5 font-mono text-[12.5px] text-ink">{subject}</code>}
        </span>
        {call.status === 'running' && call.received !== undefined && (
          <span className="shrink-0 font-mono text-xs text-faint tabular-nums">{(call.received / 1000).toFixed(1)}k chars</span>
        )}
        {hasDetails && <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-faint transition-transform ${open ? 'rotate-90' : ''}`} />}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0 }} animate={{ height: 'auto' }} exit={{ height: 0 }} transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}>
            <div className="max-h-80 overflow-auto border-t border-line bg-[#0d1014] py-2.5">
              {call.content !== undefined && call.status !== 'error' ? (
                <CodeBlock code={call.content} path={call.path ?? ''} />
              ) : (
                <pre className="px-3 font-mono text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-soft">{call.output}</pre>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
