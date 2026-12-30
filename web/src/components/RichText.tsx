import type { ReactNode } from 'react';

function inline(text: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((piece, index) => {
    if (/^`.+`$/.test(piece)) {
      return (
        <code key={index} className="rounded-[5px] bg-white/[0.08] px-1.5 py-0.5 font-mono text-[0.88em] break-words text-ink">
          {piece.slice(1, -1)}
        </code>
      );
    }
    if (/^\*\*.+\*\*$/.test(piece)) {
      return (
        <strong key={index} className="font-semibold text-white">
          {piece.slice(2, -2)}
        </strong>
      );
    }
    return piece;
  });
}

/** Renders the little Markdown that agents use in chat: paragraphs, lists, bold and inline code. */
export function RichText({ text }: { text: string }) {
  const blocks = text.trim().split(/\n{2,}/);
  return (
    <div className="space-y-2.5">
      {blocks.map((block, index) => {
        const lines = block.split('\n');
        if (lines.every((line) => /^\s*([-*]|\d+\.)\s/.test(line))) {
          return (
            <ul key={index} className="list-disc space-y-1 pl-5 marker:text-accent">
              {lines.map((line, item) => (
                <li key={item}>{inline(line.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={index} className="whitespace-pre-line">
            {inline(block.replace(/^#{1,4}\s+/, ''))}
          </p>
        );
      })}
    </div>
  );
}
