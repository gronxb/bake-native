import type { NativeView } from '@bake-native/core';

export interface LinkPressEvent {
  url: string;
}

export interface ContentSizeEvent {
  width: number;
  height: number;
}

/**
 * Native rich Markdown view: UITextView + NSAttributedString on iOS, TextView + SpannableStringBuilder
 * on Android, semantic HTML on web. Supports GFM, inline rich spans without line breaks, native text
 * selection, interactive links, and width-dependent streaming auto-height.
 * @role document
 * @size css
 * @interactive
 */
export interface EnrichedMarkdown extends NativeView {
  /** Markdown source text (GFM supported, streaming-safe). */
  markdown?: string;
  /** JSON-encoded MarkdownStyle theme overrides. */
  markdownStyleJson?: string;
  /**
   * Enable native text selection and copy handles.
   * @default true
   */
  selectable?: boolean;
  /**
   * Respect OS dynamic font scaling.
   * @default true
   */
  allowFontScaling?: boolean;
  /**
   * Hint that content is actively streaming tokens.
   * @default false
   */
  streaming?: boolean;
  /** Emitted when a user taps a markdown link. */
  onLinkPress(event: LinkPressEvent): void;
  /** Emitted when a user long-presses a markdown link. */
  onLinkLongPress(event: LinkPressEvent): void;
  /** Emitted when the rendered document height changes (e.g. during streaming). */
  onContentSizeChange(event: ContentSizeEvent): void;
}
