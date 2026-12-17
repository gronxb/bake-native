// The Markdown document as renderer elements (headings, paragraphs, lists, quotes, fences, tables,
// rules, inline spans and links): the web's semantic HTML, and the desktop hosts' rendering, where
// BakeNative lays it out and draws it natively. iOS and Android use their text views instead.
import { Fragment, type CSSProperties } from 'react';
import { isSafeLinkUrl, type BlockNode, type InlineNode } from './parser';
import type { EnrichedMarkdownProps, MarkdownStyle } from './types';

type LinkHandler = EnrichedMarkdownProps['onLinkPress'];

// What only the web has. Links navigate there; on a native host, as in the iOS and Android text
// views, a press goes to onLinkPress and nowhere else. The web draws list markers and
// line-through; a native host draws neither (bake build's element-del and css-list-style rules),
// so there the markers are text and struck text is drawn without its line.
const web = import.meta.env.BAKE_TARGET === 'web';

/** The blocks of a parsed document, with link presses sent to the handlers. */
export function MarkdownBlocks({
  blocks,
  markdownStyle,
  onLinkPress,
  onLinkLongPress,
}: {
  blocks: readonly BlockNode[];
  markdownStyle?: MarkdownStyle;
  onLinkPress?: LinkHandler;
  onLinkLongPress?: LinkHandler;
}) {
  return <>{blocks.map((block, index) => renderBlock(block, index, markdownStyle, onLinkPress, onLinkLongPress))}</>;
}

function renderInline(
  nodes: readonly InlineNode[],
  style: MarkdownStyle | undefined,
  onLinkPress: LinkHandler,
  onLinkLongPress: LinkHandler,
  keyPrefix: string,
) {
  return nodes.map((node, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (node.kind) {
      case 'text':
        return <Fragment key={key}>{node.text}</Fragment>;
      case 'strong':
        return (
          <strong key={key} style={style?.strong?.color ? { color: style.strong.color } : undefined}>
            {renderInline(node.children, style, onLinkPress, onLinkLongPress, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} style={style?.em?.color ? { color: style.em.color } : undefined}>
            {renderInline(node.children, style, onLinkPress, onLinkLongPress, key)}
          </em>
        );
      case 'strongEm':
        return (
          <strong key={key} style={style?.strong?.color ? { color: style.strong.color } : undefined}>
            <em>{renderInline(node.children, style, onLinkPress, onLinkLongPress, key)}</em>
          </strong>
        );
      case 'strike': {
        const color = style?.strikethrough?.color ? { color: style.strikethrough.color } : undefined;
        const children = renderInline(node.children, style, onLinkPress, onLinkLongPress, key);
        return web ? (
          <del key={key} style={color}>
            {children}
          </del>
        ) : (
          <span key={key} style={color}>
            {children}
          </span>
        );
      }
      case 'code':
        return (
          <code
            key={key}
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: style?.code?.fontSize ?? '0.88em',
              color: style?.code?.color ?? 'inherit',
              backgroundColor: style?.code?.backgroundColor ?? 'rgba(128, 128, 128, 0.18)',
              borderRadius: 4,
              padding: '1px 5px',
            }}
          >
            {node.text}
          </code>
        );
      case 'link': {
        if (!isSafeLinkUrl(node.url)) {
          return (
            <Fragment key={key}>
              {renderInline(node.children, style, onLinkPress, onLinkLongPress, key)}
            </Fragment>
          );
        }
        const navigation = web
          ? { href: node.url, rel: 'noopener noreferrer', target: '_blank' }
          : undefined;
        return (
          <a
            {...navigation}
            key={key}
            onClick={(e) => {
              if (onLinkPress) {
                e.preventDefault();
                onLinkPress({ url: node.url });
              }
            }}
            onContextMenu={(e) => {
              if (onLinkLongPress) {
                e.preventDefault();
                onLinkLongPress({ url: node.url });
              }
            }}
            style={{
              color: style?.link?.color ?? '#60A5FA',
              textDecoration: style?.link?.underline === false ? 'none' : 'underline',
              cursor: 'pointer',
            }}
          >
            {renderInline(node.children, style, onLinkPress, onLinkLongPress, key)}
          </a>
        );
      }
    }
  });
}

function renderBlock(
  block: BlockNode,
  index: number,
  ms: MarkdownStyle | undefined,
  onLinkPress: LinkHandler,
  onLinkLongPress: LinkHandler,
) {
  const key = `blk-${index}`;
  const baseColor = ms?.paragraph?.color ?? '#F4F4F5';
  const baseFontSize = ms?.paragraph?.fontSize ?? 15;
  const baseLineHeight = ms?.paragraph?.lineHeight ?? 22;

  switch (block.kind) {
    case 'heading': {
      const hKey = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
      const hs = ms?.[hKey];
      const defaultSizes = [22, 19, 17, 16, 15, 14];
      const fs = hs?.fontSize ?? defaultSizes[block.level - 1]!;
      const lh = hs?.lineHeight ?? Math.round(fs * 1.35);
      const headingStyle: CSSProperties = {
        margin: `${hs?.marginTop ?? (index === 0 ? 0 : 10)}px 0 ${hs?.marginBottom ?? 6}px 0`,
        fontSize: fs,
        lineHeight: `${lh}px`,
        fontWeight: (hs?.fontWeight ?? '700') as CSSProperties['fontWeight'],
        color: hs?.color ?? baseColor,
      };
      const content = renderInline(block.tokens, ms, onLinkPress, onLinkLongPress, key);
      if (block.level === 1) return <h1 key={key} style={headingStyle}>{content}</h1>;
      if (block.level === 2) return <h2 key={key} style={headingStyle}>{content}</h2>;
      if (block.level === 3) return <h3 key={key} style={headingStyle}>{content}</h3>;
      if (block.level === 4) return <h4 key={key} style={headingStyle}>{content}</h4>;
      if (block.level === 5) return <h5 key={key} style={headingStyle}>{content}</h5>;
      return <h6 key={key} style={headingStyle}>{content}</h6>;
    }
    case 'paragraph':
      return (
        <p
          key={key}
          style={{
            margin: `0 0 ${ms?.paragraph?.marginBottom ?? 8}px 0`,
            fontSize: baseFontSize,
            lineHeight: `${baseLineHeight}px`,
            color: baseColor,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {renderInline(block.tokens, ms, onLinkPress, onLinkLongPress, key)}
        </p>
      );
    case 'codeBlock':
      return (
        <pre
          data-language={block.language || undefined}
          key={key}
          style={{
            margin: `4px 0 ${ms?.codeBlock?.marginBottom ?? 10}px 0`,
            padding: ms?.codeBlock?.padding ?? 12,
            borderRadius: ms?.codeBlock?.borderRadius ?? 8,
            backgroundColor: ms?.codeBlock?.backgroundColor ?? 'rgba(255, 255, 255, 0.06)',
            border: `1px solid ${ms?.codeBlock?.borderColor ?? 'rgba(255, 255, 255, 0.12)'}`,
            color: ms?.codeBlock?.color ?? '#E4E4E7',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: ms?.codeBlock?.fontSize ?? 13,
            lineHeight: `${ms?.codeBlock?.lineHeight ?? 19}px`,
            overflowX: 'auto',
            whiteSpace: 'pre',
          }}
        >
          <code>{block.code}</code>
        </pre>
      );
    case 'blockquote':
      return (
        <blockquote
          key={key}
          style={{
            margin: `4px 0 ${ms?.blockquote?.marginBottom ?? 10}px 0`,
            paddingLeft: ms?.blockquote?.gapWidth ?? 12,
            borderLeft: `${ms?.blockquote?.borderWidth ?? 3}px solid ${ms?.blockquote?.borderColor ?? 'rgba(255, 255, 255, 0.28)'}`,
            backgroundColor: ms?.blockquote?.backgroundColor,
            color: ms?.blockquote?.color ?? '#A1A1AA',
            fontSize: baseFontSize,
            lineHeight: `${baseLineHeight}px`,
          }}
        >
          {renderInline(block.tokens, ms, onLinkPress, onLinkLongPress, key)}
        </blockquote>
      );
    case 'bulletList':
      return (
        <ul
          key={key}
          style={{
            margin: `0 0 ${ms?.list?.marginBottom ?? 8}px 0`,
            paddingLeft: ms?.list?.marginLeft ?? 20,
            fontSize: ms?.list?.fontSize ?? baseFontSize,
            lineHeight: `${ms?.list?.lineHeight ?? baseLineHeight}px`,
            color: ms?.list?.color ?? baseColor,
          }}
        >
          {block.items.map((item, idx) => (
            <li
              key={`${key}-li-${idx}`}
              style={{
                marginLeft: item.depth * 14,
                listStyleType: web && item.checked === undefined ? 'disc' : 'none',
                marginBottom: 4,
              }}
            >
              {item.checked !== undefined ? (item.checked ? '☑ ' : '☐ ') : web ? null : '• '}
              {renderInline(item.tokens, ms, onLinkPress, onLinkLongPress, `${key}-li-${idx}`)}
            </li>
          ))}
        </ul>
      );
    case 'orderedList':
      return (
        <ol
          key={key}
          {...(web ? { start: block.items[0]?.index ?? 1 } : undefined)}
          style={{
            margin: `0 0 ${ms?.list?.marginBottom ?? 8}px 0`,
            paddingLeft: ms?.list?.marginLeft ?? 22,
            fontSize: ms?.list?.fontSize ?? baseFontSize,
            lineHeight: `${ms?.list?.lineHeight ?? baseLineHeight}px`,
            color: ms?.list?.color ?? baseColor,
          }}
        >
          {block.items.map((item, idx) => (
            <li key={`${key}-ol-${idx}`} style={{ marginLeft: item.depth * 14, marginBottom: 4 }}>
              {web ? null : `${item.index}. `}
              {renderInline(item.tokens, ms, onLinkPress, onLinkLongPress, `${key}-ol-${idx}`)}
            </li>
          ))}
        </ol>
      );
    case 'table':
      if (!web) return renderGridTable(block, key, ms, baseColor, onLinkPress, onLinkLongPress);
      return (
        <table
          key={key}
          style={{
            width: '100%',
            borderCollapse: 'collapse',
            margin: `4px 0 ${ms?.table?.marginBottom ?? 10}px 0`,
            fontSize: ms?.table?.fontSize ?? 13,
            lineHeight: `${ms?.table?.lineHeight ?? 19}px`,
            color: ms?.table?.color ?? baseColor,
          }}
        >
          <thead>
            <tr>
              {block.headers.map((cell, ci) => (
                <th
                  key={`${key}-th-${ci}`}
                  style={{
                    textAlign: 'left',
                    padding: '6px 10px',
                    fontWeight: 600,
                    color: ms?.table?.headerColor ?? baseColor,
                    backgroundColor: ms?.table?.headerBackgroundColor ?? 'rgba(255, 255, 255, 0.06)',
                    border: `1px solid ${ms?.table?.borderColor ?? 'rgba(255, 255, 255, 0.14)'}`,
                  }}
                >
                  {renderInline(cell, ms, onLinkPress, onLinkLongPress, `${key}-th-${ci}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, ri) => (
              <tr key={`${key}-tr-${ri}`}>
                {row.map((cell, ci) => (
                  <td
                    key={`${key}-td-${ri}-${ci}`}
                    style={{
                      padding: '6px 10px',
                      border: `1px solid ${ms?.table?.borderColor ?? 'rgba(255, 255, 255, 0.14)'}`,
                    }}
                  >
                    {renderInline(cell, ms, onLinkPress, onLinkLongPress, `${key}-td-${ri}-${ci}`)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'thematicBreak':
      return (
        <hr
          key={key}
          style={{
            border: 'none',
            borderTop: `${ms?.thematicBreak?.height ?? 1}px solid ${ms?.thematicBreak?.color ?? 'rgba(255, 255, 255, 0.16)'}`,
            margin: `${ms?.thematicBreak?.marginTop ?? 12}px 0 ${ms?.thematicBreak?.marginBottom ?? 12}px 0`,
          }}
        />
      );
  }
}

/**
 * A table on a native host: rows of equal-width cells. Native table layout takes only
 * `border-collapse: collapse` from a stylesheet, which a module's inline styles cannot set, so the
 * grid is drawn with flex rows, with the table roles for assistive technology.
 */
function renderGridTable(
  block: Extract<BlockNode, { kind: 'table' }>,
  key: string,
  ms: MarkdownStyle | undefined,
  baseColor: string,
  onLinkPress: LinkHandler,
  onLinkLongPress: LinkHandler,
) {
  const border = `1px solid ${ms?.table?.borderColor ?? 'rgba(255, 255, 255, 0.14)'}`;
  const headerColor = ms?.table?.headerColor ?? baseColor;
  const headerBackground = ms?.table?.headerBackgroundColor ?? 'rgba(255, 255, 255, 0.06)';
  const row = (cells: readonly (readonly InlineNode[])[], header: boolean, rowKey: string) => (
    <div key={rowKey} role="row" style={{ display: 'flex', flexDirection: 'row' }}>
      {cells.map((content, ci) => (
        <div key={`${rowKey}-${ci}`} role={header ? 'columnheader' : 'cell'}
          style={{
            flex: 1,
            minWidth: 0,
            padding: '6px 10px',
            borderRight: border,
            borderBottom: border,
            fontWeight: header ? 600 : undefined,
            color: header ? headerColor : undefined,
            backgroundColor: header ? headerBackground : undefined,
          }}
        >
          {renderInline(content, ms, onLinkPress, onLinkLongPress, `${rowKey}-${ci}`)}
        </div>
      ))}
    </div>
  );
  return (
    <div
      key={key}
      role="table"
      style={{
        margin: `4px 0 ${ms?.table?.marginBottom ?? 10}px 0`,
        borderTop: border,
        borderLeft: border,
        fontSize: ms?.table?.fontSize ?? 13,
        lineHeight: `${ms?.table?.lineHeight ?? 19}px`,
        color: ms?.table?.color ?? baseColor,
      }}
    >
      {row(block.headers, true, `${key}-th`)}
      {block.rows.map((cells, ri) => row(cells, false, `${key}-tr-${ri}`))}
    </div>
  );
}
