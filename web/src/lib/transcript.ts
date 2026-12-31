import type { AgentStreamEvent, MessagePart, SavedMessage, ToolCallEvent } from './types';

const MAX_OUTPUT = 4000;

/** Collects what the agent says and does during one part of a build, for the saved chat. */
export class Transcript {
  readonly message: SavedMessage = { role: 'assistant', parts: [] };

  observe(event: AgentStreamEvent): void {
    const { parts } = this.message;
    if (event.type === 'assistant_delta') {
      addText(parts, event.text);
    } else if (event.type === 'tool_call') {
      // The code itself is saved with the game's files.
      const { content: _content, received: _received, ...call } = event.call;
      const index = parts.findIndex((part) => part.type === 'tool' && part.call.id === call.id);
      if (index < 0) parts.push({ type: 'tool', call });
      else parts[index] = { type: 'tool', call };
    } else if (event.type === 'tool_result') {
      const call = this.calls().find((item) => item.id === event.id);
      if (call) Object.assign(call, { status: event.ok ? 'done' : 'error', output: event.output.slice(0, MAX_OUTPUT) });
    } else if (event.type === 'error') {
      this.end('Interrupted', event.message);
    }
  }

  /** The person pressed Stop or left the page. */
  stop(): void {
    this.end('Stopped', 'Stopped. Send a message to carry on.');
  }

  private end(output: string, error: string): void {
    for (const call of this.calls()) if (call.status === 'running') Object.assign(call, { status: 'error', output });
    this.message.error = error;
  }

  private calls(): ToolCallEvent[] {
    return this.message.parts.flatMap((part) => (part.type === 'tool' ? [part.call] : []));
  }
}

function addText(parts: MessagePart[], text: string): void {
  const last = parts.at(-1);
  if (last?.type === 'text') last.text += text;
  else if (text.trim() !== '') parts.push({ type: 'text', text });
}
