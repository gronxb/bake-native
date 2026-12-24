import { createElement, type ReactNode } from 'react';
import { ScrollView, Text, View, type TextStyle } from '@bake-native/react';
import { isSafeLinkUrl, type BlockNode, type InlineNode } from './parser';
import type { EnrichedMarkdownProps } from './types';

type DocumentProps = Pick<EnrichedMarkdownProps, 'markdownStyle' | 'onLinkPress' | 'onLinkLongPress'> & {
  blocks: readonly BlockNode[];
};

// Desktop hosts lay out the document with native text runs. The web renderer owns HTML semantics.
export function MarkdownBlocks({ blocks, markdownStyle: ms, onLinkPress, onLinkLongPress }: DocumentProps) {
  const paragraph = ms?.paragraph;
  const base = {
    color: paragraph?.color ?? '#F4F4F5',
    fontSize: paragraph?.fontSize ?? 15,
    lineHeight: paragraph?.lineHeight ?? 22,
  };

  function inline(nodes: readonly InlineNode[]): ReactNode {
    return nodes.map((node, i) => {
      if (node.kind === 'text') return node.text;
      if (node.kind === 'code') {
        return (
          <Text key={i} style={{
            fontFamily: 'monospace',
            fontSize: ms?.code?.fontSize ?? Math.round(base.fontSize * 0.88),
            color: ms?.code?.color,
            backgroundColor: ms?.code?.backgroundColor ?? 'rgba(128, 128, 128, 0.18)',
            borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1,
          }}>{node.text}</Text>
        );
      }
      const children = inline(node.children);
      if (node.kind === 'link') {
        if (!isSafeLinkUrl(node.url)) return children;
        // Use the Text host directly for secondary clicks. Text only forwards presses.
        return createElement('bake-text', {
          key: i,
          role: 'link',
          onClick: () => onLinkPress?.({ url: node.url }),
          onContextMenu: onLinkLongPress && ((event: { preventDefault(): void }) => {
            event.preventDefault();
            onLinkLongPress({ url: node.url });
          }),
          style: {
            color: ms?.link?.color ?? '#60A5FA',
            textDecoration: ms?.link?.underline === false ? 'none' : 'underline',
          },
        }, children);
      }
      if (node.kind === 'strike') {
        return <Text key={i} style={{ color: ms?.strikethrough?.color }}>{children}</Text>;
      }
      return (
        <Text key={i} style={{
          fontWeight: node.kind === 'em' ? undefined : 'bold',
          fontStyle: node.kind === 'strong' ? undefined : 'italic',
          color: node.kind === 'em' ? ms?.em?.color : ms?.strong?.color,
        }}>{children}</Text>
      );
    });
  }

  function renderBlock(block: BlockNode, index: number) {
    switch (block.kind) {
      case 'paragraph':
        return (
          <Text key={index} role="paragraph" style={{
            ...base, whiteSpace: 'pre-wrap', marginTop: paragraph?.marginTop ?? 0, marginBottom: paragraph?.marginBottom ?? 8,
          }}>{inline(block.tokens)}</Text>
        );
      case 'heading': {
        const heading = ms?.[`h${block.level}` as const];
        const fontSize = heading?.fontSize ?? [22, 19, 17, 16, 15, 14][block.level - 1]!;
        return (
          <Text key={index} role="heading" aria-level={block.level} style={{
            marginTop: heading?.marginTop ?? (index === 0 ? 0 : 10),
            marginBottom: heading?.marginBottom ?? 6,
            fontSize,
            lineHeight: heading?.lineHeight ?? Math.round(fontSize * 1.35),
            fontWeight: (heading?.fontWeight ?? '700') as TextStyle['fontWeight'],
            color: heading?.color ?? base.color,
          }}>{inline(block.tokens)}</Text>
        );
      }
      case 'codeBlock': {
        const code = ms?.codeBlock;
        return (
          <ScrollView key={index} horizontal style={{
            marginTop: 4, marginBottom: code?.marginBottom ?? 10,
            borderRadius: code?.borderRadius ?? 8,
            backgroundColor: code?.backgroundColor ?? 'rgba(255, 255, 255, 0.06)',
            borderWidth: 1, borderColor: code?.borderColor ?? 'rgba(255, 255, 255, 0.12)',
          }}>
            <Text style={{
              whiteSpace: 'pre-wrap', padding: code?.padding ?? 12,
              fontFamily: 'monospace', fontSize: code?.fontSize ?? 13, lineHeight: code?.lineHeight ?? 19,
              color: code?.color ?? '#E4E4E7',
            }}>{block.code}</Text>
          </ScrollView>
        );
      }
      case 'blockquote': {
        const quote = ms?.blockquote;
        return (
          <Text key={index} style={{
            ...base, whiteSpace: 'pre-wrap', marginTop: 4, marginBottom: quote?.marginBottom ?? 10,
            paddingLeft: quote?.gapWidth ?? 12, borderWidth: 0, borderStyle: 'solid',
            borderLeftWidth: quote?.borderWidth ?? 3,
            borderLeftColor: quote?.borderColor ?? 'rgba(255, 255, 255, 0.28)',
            backgroundColor: quote?.backgroundColor, color: quote?.color ?? '#A1A1AA',
          }}>{inline(block.tokens)}</Text>
        );
      }
      case 'orderedList':
      case 'bulletList': {
        const list = ms?.list;
        const ordered = block.kind === 'orderedList';
        return (
          <View key={index} role="list" style={{
            marginBottom: list?.marginBottom ?? 8, paddingLeft: list?.marginLeft ?? (ordered ? 22 : 20),
          }}>
            {block.items.map((item, i) => (
              <Text key={i} role="listitem" style={{
                marginLeft: item.depth * 14, marginBottom: 4,
                fontSize: list?.fontSize ?? base.fontSize, lineHeight: list?.lineHeight ?? base.lineHeight,
                color: list?.color ?? base.color,
              }}>
                {ordered ? `${item.index}. ` : item.checked === undefined ? '• ' : item.checked ? '☑ ' : '☐ '}
                {inline(item.tokens)}
              </Text>
            ))}
          </View>
        );
      }
      case 'table': {
        const table = ms?.table;
        const borderColor = table?.borderColor ?? 'rgba(255, 255, 255, 0.14)';
        return (
          <View key={index} role="table" style={{
            marginTop: 4, marginBottom: table?.marginBottom ?? 10, borderTopWidth: 1, borderLeftWidth: 1, borderColor,
          }}>
            {[block.headers, ...block.rows].map((row, ri) => (
              <View key={ri} role="row" style={{ flexDirection: 'row' }}>
                {row.map((cell, ci) => (
                  <Text key={ci} role={ri === 0 ? 'columnheader' : 'cell'} style={{
                    flex: 1, minWidth: 0, paddingVertical: 6, paddingHorizontal: 10,
                    borderWidth: 0, borderStyle: 'solid', borderRightWidth: 1, borderBottomWidth: 1, borderColor,
                    fontSize: table?.fontSize ?? 13, lineHeight: table?.lineHeight ?? 19,
                    fontWeight: ri === 0 ? 600 : undefined,
                    color: (ri === 0 ? table?.headerColor : table?.color) ?? base.color,
                    backgroundColor: ri === 0 ? table?.headerBackgroundColor ?? 'rgba(255, 255, 255, 0.06)' : undefined,
                  }}>{inline(cell)}</Text>
                ))}
              </View>
            ))}
          </View>
        );
      }
      case 'thematicBreak':
        return (
          <View key={index} role="separator" style={{
            height: ms?.thematicBreak?.height ?? 1,
            backgroundColor: ms?.thematicBreak?.color ?? 'rgba(255, 255, 255, 0.16)',
            marginTop: ms?.thematicBreak?.marginTop ?? 12, marginBottom: ms?.thematicBreak?.marginBottom ?? 12,
          }} />
        );
    }
  }

  return <>{blocks.map(renderBlock)}</>;
}
