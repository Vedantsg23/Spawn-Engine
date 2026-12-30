'use client';

import { Check, ChevronRight, Copy, FileCode2, FileText, Folder } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useStudioStore } from '@/lib/store';
import type { SandboxFile } from '@/lib/types';
import { CodeBlock } from './CodeBlock';

interface TreeNode {
  name: string;
  path: string;
  children: TreeNode[];
}

function buildTree(files: SandboxFile[]): TreeNode[] {
  const root: TreeNode = { name: '', path: '', children: [] };
  for (const file of files) {
    let node = root;
    for (const name of file.path.split('/')) {
      const path = node.path ? `${node.path}/${name}` : name;
      let child = node.children.find((item) => item.name === name);
      if (!child) {
        child = { name, path, children: [] };
        node.children.push(child);
      }
      node = child;
    }
  }
  const sort = (nodes: TreeNode[]): TreeNode[] => {
    for (const node of nodes) sort(node.children);
    return nodes.sort((a, b) => Number(b.children.length > 0) - Number(a.children.length > 0) || a.name.localeCompare(b.name));
  };
  return sort(root.children);
}

export function CodeViewer() {
  const files = useStudioStore((state) => state.files);
  const selected = useStudioStore((state) => state.selectedFilePath);
  const selectFile = useStudioStore((state) => state.selectFile);
  const tree = useMemo(() => buildTree(files), [files]);
  const file = files.find((item) => item.path === selected);

  if (files.length === 0) {
    return <p className="grid h-full place-items-center px-6 text-center text-[14.5px] text-soft">Files appear here once the sandbox is set up.</p>;
  }
  return (
    <div className="flex h-full min-h-0 max-sm:flex-col">
      <nav aria-label="Files" className="shrink-0 overflow-auto border-line p-2 max-sm:max-h-40 max-sm:border-b sm:w-56 sm:border-r">
        <Tree nodes={tree} depth={0} selected={selected} onSelect={selectFile} />
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#0d1014]">
        {file && (
          <>
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-line pr-1.5 pl-4">
              <code className="truncate font-mono text-[12.5px] text-soft">{file.path}</code>
              <CopyButton text={file.content} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto py-3">
              <CodeBlock key={file.path} code={file.content} path={file.path} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (error) {
      console.warn('Clipboard is not available', error);
    }
  };
  const label = copied ? 'Copied' : 'Copy file';
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} onClick={() => void copy()}>
      {copied ? <Check className="size-4 text-accent" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
    </button>
  );
}

interface TreeProps {
  nodes: TreeNode[];
  depth: number;
  selected: string | null;
  onSelect: (path: string) => void;
}

function Tree({ nodes, depth, selected, onSelect }: TreeProps) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (path: string): void => {
    const next = new Set(closed);
    if (!next.delete(path)) next.add(path);
    setClosed(next);
  };
  return (
    <ul>
      {nodes.map((node) => {
        const isFolder = node.children.length > 0;
        const isOpen = !closed.has(node.path);
        const isSelected = node.path === selected;
        const Icon = isFolder ? Folder : /\.(ts|js|html|css)$/.test(node.name) ? FileCode2 : FileText;
        return (
          <li key={node.path}>
            <button
              type="button"
              aria-expanded={isFolder ? isOpen : undefined}
              aria-current={isSelected ? 'true' : undefined}
              onClick={() => (isFolder ? toggle(node.path) : onSelect(node.path))}
              style={{ paddingLeft: 8 + depth * 14 }}
              className={`flex h-8 w-full items-center gap-2 rounded-lg pr-2 text-left text-[13.5px] transition-colors ${
                isSelected ? 'bg-accent/[0.13] text-white' : 'text-soft hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              {isFolder && <ChevronRight className={`-mr-1 size-3.5 shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`} aria-hidden="true" />}
              <Icon className={`size-4 shrink-0 ${isSelected ? 'text-accent' : 'text-faint'}`} aria-hidden="true" />
              <span className="truncate">{node.name}</span>
            </button>
            {isFolder && isOpen && <Tree nodes={node.children} depth={depth + 1} selected={selected} onSelect={onSelect} />}
          </li>
        );
      })}
    </ul>
  );
}
