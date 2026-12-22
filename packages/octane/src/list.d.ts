import type { JSX } from 'octane/jsx-runtime';
import type { ViewStyle } from '@bake-native/core';
import type { OctaneStyle } from './style-types.js';

export type ListRenderItem<Item> = (info: { item: Item; index: number }) => unknown;

export interface ListScrollEvent {
  readonly scrollOffset: number;
  readonly contentHeight: number;
  readonly viewportHeight: number;
  readonly isAtEnd: boolean;
}

export interface ListHandle {
  scrollToOffset(options: { offset: number; animated?: boolean }): void;
  scrollToEnd(options?: { animated?: boolean }): void;
  scrollToIndex(options: { index: number; animated?: boolean }): void;
}

export interface ListProps<Item> {
  data: readonly Item[];
  /** Fixed row height in px (mutually exclusive with `estimatedItemHeight`). */
  itemHeight?: number;
  /** Initial row height estimate in px for dynamic-height rows (requires `style`). */
  estimatedItemHeight?: number;
  renderItem: ListRenderItem<Item>;
  keyExtractor?(item: Item, index: number): string;
  recycleItems?: boolean;
  recycleViews?: boolean;
  overscan?: number;
  initialCount?: number;
  poolSize?: number;
  /** Pin scroll to the latest/bottom edge and auto-follow streaming appends & height growth (requires `style`). */
  stickyToBottom?: boolean;
  /** Align short content flush with the bottom edge of the scrollport (requires `style`). */
  alignToEnd?: boolean;
  /** Place row 0 at the bottom and grow older items upward for reverse-chronological timelines (requires `style`). */
  inverted?: boolean;
  /** Scroll progress callback for bounded `<List>` scrollports (requires `style`). */
  onScroll?: (event: ListScrollEvent) => void;
  class?: string;
  className?: string;
  style?: OctaneStyle<ViewStyle>;
  ref?: { current: ListHandle | null } | ((handle: ListHandle | null) => void);
  /** Optional native slot renderer for signal-driven rows. */
  renderSlot?(initialIndex: number, registerBinder: (fn: (index: number) => void) => () => void, slot: number): unknown;
}

export function List<Item>(props: ListProps<Item>): JSX.Element;
