import { useMemo, useRef } from 'react';
import { Platform } from '@bake-native/core';
import { defineCustomView, View, type LayoutChangeEvent, type ViewProps } from '@bake-native/react';
import { MarkdownBlocks } from './markdown.portable';
import { parseMarkdown } from './parser';
import type { EnrichedMarkdownProps as EnrichedMarkdownBaseProps } from './types';

export type EnrichedMarkdownProps = ViewProps & EnrichedMarkdownBaseProps;

/**
 * `BakeNativeCustomViewRegistry.register(name: "EnrichedMarkdown")`:
 * - iOS: `UITextView` + `NSAttributedString` + `BakeNativeCustomViewMeasuring` auto-height
 * - Android: `TextView` + `SpannableStringBuilder` + `setIntrinsicSizeReporter` auto-height
 */
const NativeMarkdown = defineCustomView<EnrichedMarkdownProps>({
  name: 'EnrichedMarkdown',
  serializePayload: (props) => ({
    markdown: String(props.markdown ?? ''),
    markdownStyle: props.markdownStyle ?? {},
    selectable: props.selectable ?? true,
    allowFontScaling: props.allowFontScaling ?? true,
    streaming: props.streaming ?? false,
  }),
  onEvent: (ev, props) => {
    const detail = (ev.detail ?? {}) as Record<string, unknown>;
    if (ev.type === 'linkPress' && typeof detail.url === 'string') {
      props.onLinkPress?.({ url: detail.url });
    } else if (ev.type === 'linkLongPress' && typeof detail.url === 'string') {
      props.onLinkLongPress?.({ url: detail.url });
    } else if (
      ev.type === 'contentSizeChange' &&
      typeof detail.width === 'number' &&
      typeof detail.height === 'number'
    ) {
      props.onContentSizeChange?.({ width: detail.width, height: detail.height });
    }
  },
});

/**
 * Desktop (macOS and Windows GPUI hosts): the document as BakeNative elements, laid out and drawn
 * by the host, with selectable text, link presses and its laid-out size as the content size.
 */
function DesktopMarkdown({
  accessibilityLabel,
  markdown,
  markdownStyle,
  nativeID,
  className,
  onContentSizeChange,
  onLinkLongPress,
  onLinkPress,
  selectable = true,
  style,
  testID,
}: EnrichedMarkdownProps) {
  const blocks = useMemo(() => parseMarkdown(markdown), [markdown]);
  const last = useRef({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    if (width <= 0 || height <= 0 || (width === last.current.width && height === last.current.height)) return;
    last.current = { width, height };
    onContentSizeChange?.({ width, height });
  };
  return (
    <View
      accessibilityLabel={accessibilityLabel}
      className={className}
      nativeID={nativeID}
      onLayout={onLayout}
      style={[{ width: '100%' }, style]}
      testID={testID}
    >
      <article style={{ display: 'block', userSelect: selectable ? 'text' : 'none' }}>
        <MarkdownBlocks
          blocks={blocks}
          markdownStyle={markdownStyle}
          onLinkLongPress={onLinkLongPress}
          onLinkPress={onLinkPress}
        />
      </article>
    </View>
  );
}

/** The web resolves `./render.web.tsx` (semantic HTML, selection, ResizeObserver) instead. */
export function EnrichedMarkdown(props: EnrichedMarkdownProps) {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? (
    <NativeMarkdown {...props} />
  ) : (
    <DesktopMarkdown {...props} />
  );
}
