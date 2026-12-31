import 'server-only';
import { readSandboxFile, runSandboxCommand } from './daytona';
import { readStarterGame } from './template';
import type { AgentStreamEvent, EmitEvent } from './types';

const MAIN = 'src/game/main.ts';
/** How often one part of a build may be sent back to the model. */
const MAX_REQUESTS = 4;

export interface ReviewRequest {
  /** What to tell the model. */
  text: string;
  /** The answer has to be a tool call, for models that can be made to do so. */
  needsTool: boolean;
  /** The player asked for none of this, so an answer in words is not shown. */
  isQuiet: boolean;
}

interface ReviewedRun {
  sandboxId: string;
  prompt: string;
  isNextPart: boolean;
  clock: { secondsLeft: () => number };
  signal: AbortSignal;
  emit: EmitEvent;
}

/** Decides whether a build is really over when the model stops. Models sometimes announce a game and never write it. */
export class Review {
  private requests = 0;
  private hasWritten = false;
  private hasAskedForChange = false;

  constructor(private readonly run: ReviewedRun) {
    // What an earlier part did is not known here, so take it that the change was made.
    this.hasWritten = run.isNextPart;
  }

  /** Pass every event through here, so that the review knows what was written. */
  readonly emit: EmitEvent = (event: AgentStreamEvent) => {
    if (event.type === 'file') this.hasWritten = true;
    this.run.emit(event);
  };

  /** Returns what the model still has to do, or null when the build is over. */
  async next(): Promise<ReviewRequest | null> {
    const { sandboxId, prompt, clock, signal, emit } = this.run;
    if (signal.aborted) return null;

    if ((await readSandboxFile(sandboxId, MAIN)) === (await readStarterGame())) {
      if ((this.requests += 1) > MAX_REQUESTS) {
        throw new Error('The AI stopped before it wrote your game. Send your message again.');
      }
      emit({ type: 'log', text: '[review] the game is not written yet, asking the AI to write it' });
      const request = prompt ? ` The player asked for: ${prompt}` : '';
      return {
        text: `You stopped before you wrote the game. ${MAIN} still holds the starter example, which is not what the player asked for.${request}\n\nCall write_file now with the complete game.`,
        needsTool: true,
        isQuiet: false,
      };
    }

    if (!this.hasWritten) {
      if (this.hasAskedForChange) return null;
      this.hasAskedForChange = true;
      return {
        text: 'You changed no files. If the player asked for a change, make it now with the tools. If they only asked a question that you have answered, reply with "Done".',
        needsTool: false,
        isQuiet: true,
      };
    }

    const { exitCode, output } = await runSandboxCommand(sandboxId, 'npx tsc --noEmit', clock.secondsLeft());
    if (exitCode === 0 || signal.aborted) return null;
    if ((this.requests += 1) > MAX_REQUESTS) {
      emit({ type: 'log', text: `[review] these errors are left:\n${output}` });
      return null;
    }
    emit({ type: 'log', text: `[review] the game has errors, asking the AI to fix them\n${output}` });
    return { text: `The game is not finished. "npx tsc --noEmit" reports:\n${output}\n\nFix every error now.`, needsTool: true, isQuiet: false };
  }
}

/** True when the game is written and has no errors, so that it can be opened even if the AI provider fails now. */
export async function isPlayable({ sandboxId, clock, signal }: Pick<ReviewedRun, 'sandboxId' | 'clock' | 'signal'>): Promise<boolean> {
  if (signal.aborted || (await readSandboxFile(sandboxId, MAIN)) === (await readStarterGame())) return false;
  return (await runSandboxCommand(sandboxId, 'npx tsc --noEmit', clock.secondsLeft())).exitCode === 0;
}

/** Hides what the model says, but not what it does. */
export function withoutWords(emit: EmitEvent): EmitEvent {
  return (event) => {
    if (event.type !== 'assistant_delta') emit(event);
  };
}
