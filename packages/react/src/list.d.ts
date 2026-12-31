import type { ReactElement, ReactNode, Ref } from 'react';
import type { StyleProp, ViewStyle } from './index.js';

export type ListRenderItem<Item> = (info: { item: Item; index: number }) => ReactNode;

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

export type ListLayout = 'list' | 'masonry';

export interface ListProps<Item> {
  data: readonly Item[];
  /** Fixed row height in px (mutually exclusive with `estimatedItemHeight`). */
  itemHeight?: number;
  /** Initial row height estimate in px for dynamic-height rows (requires `style`). */
  estimatedItemHeight?: number;
  renderItem: ListRenderItem<Item>;
  keyExtractor?(item: Item, index: number): string;
  /** Keep each slot's row components, with their state, effects and refs, for the next item. Default `false`. */
  recycleItems?: boolean;
  /**
   * Native only. Let the row mounted for another item take over the previous row's native views
   * where that is safe. Default `true`; `false` creates every view again.
   */
  recycleViews?: boolean;
  initialCount?: number;
  overscan?: number;
  /** Start at the last row, and follow it while new rows come and it grows (requires `style`). */
  stickyToBottom?: boolean;
  /** Align short content flush with the bottom edge of the scrollport (requires `style`). */
  alignToEnd?: boolean;
  /** Place row 0 at the bottom, where the list starts, and later rows above it (requires `style`). */
  inverted?: boolean;
  /** List layout mode: `'list'` (single column, default) or `'masonry'` (shortest-column multi-column; requires `style`). */
  layout?: ListLayout;
  /** Number of equal-width columns when `layout="masonry"` (1–64, defaults to 2). Style spacing uses CSS `gap`, `columnGap`, and `rowGap`. */
  numColumns?: number;
  /** Optional masonry predicate marking items that span all columns (requires `layout="masonry"`). */
  isFullWidth?: (item: Item, index: number) => boolean;
  /** Scroll progress callback for bounded `<List>` scrollports (requires `style`). */
  onVisibleItemsChange?: (event: { indices: number[] }) => void;
  onScroll?: (event: ListScrollEvent) => void;
  className?: string;
  style?: StyleProp<ViewStyle>;
  ref?: Ref<ListHandle>;
}

export function List<Item>(props: ListProps<Item>): ReactElement;
