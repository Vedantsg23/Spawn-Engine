import { memo, useMemo } from 'react';
import { highlight } from '@/lib/highlight';

interface CodeBlockProps {
  code: string;
  path: string;
  className?: string;
}

export const CodeBlock = memo(function CodeBlock({ code, path, className = '' }: CodeBlockProps) {
  const lines = useMemo(() => highlight(code.replace(/\n$/, ''), path), [code, path]);
  return (
    <pre className={`font-mono text-[12.5px] leading-[1.65] ${className}`}>
      <code className="grid min-w-max">
        {lines.map((line, index) => (
          <span key={index} className="flex">
            <span aria-hidden="true" className="sticky left-0 w-12 shrink-0 bg-[#0d1014] pr-4 text-right text-[#55616d] select-none">
              {index + 1}
            </span>
            <span className="pr-6 whitespace-pre">
              {line.length === 0
                ? '\n'
                : line.map((token, position) =>
                    token.kind === 'plain' ? (
                      token.text
                    ) : (
                      <span key={position} className={`tok-${token.kind}`}>
                        {token.text}
                      </span>
                    ),
                  )}
            </span>
          </span>
        ))}
      </code>
    </pre>
  );
});
