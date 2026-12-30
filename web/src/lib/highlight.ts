export type TokenKind = 'comment' | 'string' | 'keyword' | 'number' | 'type' | 'call' | 'plain';

export interface Token {
  kind: TokenKind;
  text: string;
}

const KEYWORDS =
  'abstract as async await break case catch class const continue declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface keyof let new null of override private protected public readonly return satisfies set static super switch this throw true try type typeof undefined var void while yield';

const SCRIPT = new RegExp(
  [
    '(?<comment>\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)',
    '(?<string>`(?:\\\\.|[^`\\\\])*`|\'(?:\\\\.|[^\'\\\\\\n])*\'|"(?:\\\\.|[^"\\\\\\n])*")',
    `(?<keyword>\\b(?:${KEYWORDS.split(' ').join('|')})\\b)`,
    '(?<number>\\b(?:0x[\\da-fA-F]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?)\\b)',
    '(?<type>\\b[A-Z][\\w$]*\\b)',
    '(?<call>\\b[\\w$]+(?=\\())',
  ].join('|'),
  'g',
);
const MARKUP = /(?<comment><!--[\s\S]*?-->|\/\*[\s\S]*?\*\/)|(?<string>"[^"\n]*"|'[^'\n]*')|(?<keyword><\/?[\w-]+|@[\w-]+)|(?<number>#[\da-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|ms|s|%|vh|vw)?)|(?<type>--[\w-]+)|(?<call>[\w-]+(?=\s*[:=(]))/g;

/** A small tokenizer that is good enough to read code by. Returns one token list per line. */
export function highlight(code: string, path: string): Token[][] {
  const pattern = /\.(html|css|md)$/.test(path) ? MARKUP : SCRIPT;
  const lines: Token[][] = [[]];
  const push = (kind: TokenKind, text: string): void => {
    text.split('\n').forEach((piece, index) => {
      if (index > 0) lines.push([]);
      if (piece) lines[lines.length - 1]?.push({ kind, text: piece });
    });
  };
  let last = 0;
  for (const match of code.matchAll(pattern)) {
    if (match.index > last) push('plain', code.slice(last, match.index));
    const kind = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0] ?? 'plain';
    push(kind as TokenKind, match[0]);
    last = match.index + match[0].length;
  }
  if (last < code.length) push('plain', code.slice(last));
  return lines;
}
