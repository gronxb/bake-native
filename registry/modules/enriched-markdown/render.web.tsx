import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { StyleSheet, type ViewProps } from '@bake-native/react';
import { MarkdownBlocks } from './markdown.portable';
import { parseMarkdown } from './parser';
import type { EnrichedMarkdownProps as EnrichedMarkdownBaseProps } from './types';

export type EnrichedMarkdownProps = ViewProps & EnrichedMarkdownBaseProps;

/**
 * Web implementation of `EnrichedMarkdown` rendering semantic HTML with native selection,
 * interactive link callbacks, and `ResizeObserver` content-size reporting.
 */
export function EnrichedMarkdown({
  accessibilityLabel,
  markdown,
  markdownStyle,
  onContentSizeChange,
  onLinkLongPress,
  onLinkPress,
  selectable = true,
  streaming = false,
  style,
  testID,
}: EnrichedMarkdownProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const onSizeRef = useRef(onContentSizeChange);
  onSizeRef.current = onContentSizeChange;

  const blocks = useMemo(() => parseMarkdown(markdown), [markdown]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || !onSizeRef.current) return;
    const report = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onSizeRef.current?.({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    report();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(report);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [markdown]);

  const flat = StyleSheet.flatten(style) as CSSProperties | undefined;

  return (
    <article
      aria-label={accessibilityLabel}
      data-selectable={selectable ? 'true' : 'false'}
      data-streaming={streaming ? 'true' : 'false'}
      data-testid={testID}
      ref={rootRef}
      style={{
        display: 'block',
        width: '100%',
        userSelect: selectable ? 'text' : 'none',
        WebkitUserSelect: selectable ? 'text' : 'none',
        ...flat,
      }}
    >
      <MarkdownBlocks
        blocks={blocks}
        markdownStyle={markdownStyle}
        onLinkLongPress={onLinkLongPress}
        onLinkPress={onLinkPress}
      />
    </article>
  );
}
