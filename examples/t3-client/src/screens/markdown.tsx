import { Linking } from '@bake-native/react';
import type { List, PhrasingContent, Table } from 'mdast';
import { Fragment, type ReactNode, memo, useMemo } from 'react';
import { type TokenKind, highlight } from '../state/highlight.ts';
import type { MarkdownBlock, MarkdownNode } from '../state/markdown.ts';
import { CopyButton } from './ui.tsx';

const TOKEN: Record<TokenKind, string> = {
  plain: '',
  keyword: 'text-code-keyword',
  string: 'text-code-string',
  comment: 'text-soft',
  number: 'text-code-number',
  call: 'text-code-call',
  added: 'text-good',
  removed: 'text-bad',
  mark: 'text-soft',
};
const HEADING = ['text-xl', 'text-lg', 'text-base', 'text-base', 'text-sm', 'text-sm'];
const SAFE_LINK = /^(https?|mailto):/i;

/** Coloured code. The colours are nested text, as in every app without a code view. */
export const CodeText = memo(function CodeText({ code, language }: { code: string; language: string }) {
  const tokens = useMemo(() => highlight(code, language), [code, language]);
  return (
    <text className="font-mono text-sm leading-5 text-ink">
      {tokens.map((token, index) =>
        token.kind === 'plain' ? (
          token.text
        ) : (
          <text key={index} className={TOKEN[token.kind]}>
            {token.text}
          </text>
        ),
      )}
    </text>
  );
});

function CodeBlock({ code, language }: { code: string; language: string }) {
  return (
    <view className="rounded-lg border border-solid border-line bg-side">
      <view className="min-h-9 flex-row items-center justify-between pr-1 pl-3">
        <text className="text-xs text-soft">{language || 'text'}</text>
        <CopyButton label="Copy code" text={code} />
      </view>
      <view className="px-3 pb-3">
        <CodeText code={code} language={language} />
      </view>
    </view>
  );
}

function inline(nodes: readonly PhrasingContent[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        // A line break inside a paragraph is a space in Markdown.
        return <Fragment key={index}>{node.value.replace(/\s*\n\s*/g, ' ')}</Fragment>;
      case 'strong':
        return (
          <text key={index} className="font-semibold">
            {inline(node.children)}
          </text>
        );
      case 'emphasis':
        return (
          <text key={index} className="italic">
            {inline(node.children)}
          </text>
        );
      case 'delete':
        return (
          <text key={index} className="line-through">
            {inline(node.children)}
          </text>
        );
      case 'inlineCode':
        return (
          <text key={index} className="bg-raised font-mono text-sm">
            {node.value}
          </text>
        );
      case 'break':
        return <Fragment key={index}>{'\n'}</Fragment>;
      case 'link':
        return SAFE_LINK.test(node.url) ? (
          <text
            key={index}
            accessibilityRole="link"
            className="text-accent underline"
            onPress={() => void Linking.openURL(node.url).catch(() => {})}
          >
            {inline(node.children)}
          </text>
        ) : (
          <Fragment key={index}>{inline(node.children)}</Fragment>
        );
      case 'image':
        // Pictures an agent names are files on its own machine; showing them comes later.
        return <Fragment key={index}>{node.alt || node.url}</Fragment>;
      case 'linkReference':
        return <Fragment key={index}>{inline(node.children)}</Fragment>;
      case 'html':
        return <Fragment key={index}>{node.value}</Fragment>;
      default:
        return null;
    }
  });
}

function ListItems({ list }: { list: List }) {
  return (
    <view accessibilityRole="list" className="gap-1.5">
      {list.children.map((item, index) => (
        <view key={index} accessibilityRole="listitem" className="flex-row gap-2">
          {typeof item.checked === 'boolean' ? (
            <view
              accessibilityRole="checkbox"
              aria-checked={item.checked}
              accessibilityLabel={item.checked ? 'Done' : 'Not done'}
              className={`mt-1 h-4 w-4 items-center justify-center rounded border border-solid ${item.checked ? 'border-accent bg-accent' : 'border-soft'}`}
            >
              {item.checked ? <text className="text-xs leading-3 text-on-accent">✓</text> : null}
            </view>
          ) : (
            <text className="min-w-4 text-right text-base leading-6 text-soft">
              {list.ordered ? `${(list.start ?? 1) + index}.` : '•'}
            </text>
          )}
          <view className="min-w-0 flex-1 gap-1.5">
            {item.children.map((child, part) => (
              <Node key={part} node={child} />
            ))}
          </view>
        </view>
      ))}
    </view>
  );
}

const textOf = (node: unknown): string => {
  const { value, children } = node as { value?: string; children?: readonly unknown[] };
  return value ?? children?.map(textOf).join('') ?? '';
};

/** Columns share the width by their longest cell: there is no table layout to measure them. */
function TableRows({ table }: { table: Table }) {
  const columns = table.children[0]?.children.length ?? 0;
  const widths = Array.from({ length: columns }, (_, column) =>
    Math.min(40, Math.max(6, ...table.children.map((row) => textOf(row.children[column] ?? {}).length))),
  );
  return (
    <view accessibilityRole="table">
      {table.children.map((row, index) => (
        <view
          key={index}
          accessibilityRole="row"
          className="flex-row gap-3 border-0 border-b border-solid border-line py-2"
        >
          {row.children.map((cell, column) => (
            <view
              key={column}
              accessibilityRole={index === 0 ? 'columnheader' : 'cell'}
              className="min-w-0"
              style={{ flexGrow: widths[column] ?? 1, flexShrink: 1, flexBasis: 0 }}
            >
              <text
                className={`text-sm leading-5 text-ink ${index === 0 ? 'font-semibold' : ''} ${table.align?.[column] === 'right' ? 'text-right' : table.align?.[column] === 'center' ? 'text-center' : ''}`}
              >
                {inline(cell.children)}
              </text>
            </view>
          ))}
        </view>
      ))}
    </view>
  );
}

function Node({ node }: { node: MarkdownNode }): ReactNode {
  switch (node.type) {
    case 'paragraph':
      return <text className="text-base leading-6 text-ink">{inline(node.children)}</text>;
    case 'heading':
      return (
        <text
          accessibilityRole="heading"
          aria-level={node.depth}
          className={`pt-1 font-semibold text-ink ${HEADING[node.depth - 1]}`}
        >
          {inline(node.children)}
        </text>
      );
    case 'code':
      return <CodeBlock code={node.value} language={node.lang ?? ''} />;
    case 'list':
      return <ListItems list={node} />;
    case 'blockquote':
      return (
        <view className="gap-2 border-0 border-l-2 border-solid border-line pl-3">
          {node.children.map((child, index) => (
            <Node key={index} node={child} />
          ))}
        </view>
      );
    case 'table':
      return <TableRows table={node} />;
    case 'thematicBreak':
      return <view className="my-1 h-px bg-line" />;
    case 'html':
      return <text className="text-base leading-6 text-ink">{node.value}</text>;
    default:
      return null;
  }
}

const Block = memo(function Block({ block }: { block: MarkdownBlock }) {
  return block.map((node, index) => <Node key={index} node={node} />);
});

export function Markdown({ blocks }: { blocks: readonly MarkdownBlock[] }) {
  return (
    <view className="gap-3">
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </view>
  );
}
