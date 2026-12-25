// Pure, framework-agnostic dynamic-height & chat-timeline layout engine for <List>.
// Shared by @bake-native/react and @bake-native/octane on Web and pinned to the exact same
// coordinate system & scroll-anchor invariants as GPUI (Rust), UIKit (Swift), and Android (Kotlin).

import { listRowKey } from './list-slot-pool.js';
import { STICKY_BOTTOM_THRESHOLD } from './list-contract.js';

/** Detect how many items were prepended at index 0 compared to `prevFirstKey` (0 if not a prepend). */
export function detectPrependDelta(data, prevCount, prevFirstKey, keyExtractor) {
  if (!(prevCount > 0) || data.length <= prevCount || prevFirstKey === undefined || !keyExtractor) return 0;
  const firstKey = keyExtractor(data[0], 0);
  if (firstKey === prevFirstKey) return 0;
  const maxShift = Math.min(data.length - prevCount, data.length - 1);
  for (let shift = 1; shift <= maxShift; shift++) {
    if (keyExtractor(data[shift], shift) === prevFirstKey) return shift;
  }
  return 0;
}

/**
 * Fenwick tree (Binary Indexed Tree) storing per-row height deltas from `defaultHeight`.
 * Provides O(log N) prefix sums, O(log N) height updates, and O(log^2 N) offset lookup.
 */
export function createHeightIndex(count, defaultHeight) {
  let dh = Math.max(1, Number(defaultHeight) || 1);
  let n = Math.max(0, count | 0);
  let deltas = new Float64Array(n);
  let bit = new Float64Array(n + 1);

  function bitAdd(idx, delta) {
    for (let i = idx; i <= n; i += i & -i) bit[i] += delta;
  }

  function rebuildBit() {
    bit = new Float64Array(n + 1);
    for (let i = 1; i <= n; i++) {
      bit[i] += deltas[i - 1];
      const parent = i + (i & -i);
      if (parent <= n) bit[parent] += bit[i];
    }
  }

  function prefixSum(end) {
    const clamped = Math.max(0, Math.min(n, end | 0));
    let sum = 0;
    for (let i = clamped; i > 0; i &= i - 1) sum += bit[i];
    return Math.max(0, clamped * dh + sum);
  }

  function rowHeight(row) {
    if (row < 0 || row >= n) return dh;
    return Math.max(1, dh + deltas[row]);
  }

  function totalHeight() {
    return prefixSum(n);
  }

  function setMeasured(row, height) {
    if (row < 0 || row >= n || !Number.isFinite(height)) return 0;
    const nextH = Math.max(1, height);
    const curH = rowHeight(row);
    const diff = nextH - curH;
    if (Math.abs(diff) <= 0.5) return 0;
    deltas[row] = nextH - dh;
    bitAdd(row + 1, diff);
    return diff;
  }

  function resize(newCount, newDefaultHeight, dynamic, keyHeightsForIndex) {
    const nextN = Math.max(0, newCount | 0);
    const nextDh = Math.max(1, Number(newDefaultHeight) || 1);
    if (!dynamic || Math.abs(nextDh - dh) > 0.01) {
      dh = nextDh;
      n = nextN;
      deltas = new Float64Array(n);
      bit = new Float64Array(n + 1);
      return;
    }
    const nextDeltas = new Float64Array(nextN);
    if (typeof keyHeightsForIndex === 'function') {
      for (let i = 0; i < nextN; i++) {
        const cached = keyHeightsForIndex(i);
        if (cached !== undefined) nextDeltas[i] = Math.max(1, cached) - dh;
      }
    } else {
      const keep = Math.min(n, nextN);
      for (let i = 0; i < keep; i++) nextDeltas[i] = deltas[i];
    }
    n = nextN;
    deltas = nextDeltas;
    rebuildBit();
  }

  function rowAtOffset(offset) {
    if (n === 0 || offset <= 0) return 0;
    if (offset >= totalHeight()) return n;
    let lo = 0;
    let hi = n;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (prefixSum(mid) <= offset) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  return {
    get count() {
      return n;
    },
    get defaultHeight() {
      return dh;
    },
    prefixSum,
    rowHeight,
    totalHeight,
    setMeasured,
    resize,
    rowAtOffset,
  };
}

/** The padding of a List on each side, px, as the browser resolved it. */
export const NO_LIST_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/** The place of a web row whose top is at `top` in the content of a List with `insets`. */
export function listRowStyle(insets, top, height) {
  const style = { position: 'absolute', left: insets.left + 'px', right: insets.right + 'px', top: top + 'px' };
  if (height !== undefined) style.height = height + 'px';
  return style;
}

/**
 * Pure dynamic-height & chat-timeline layout engine.
 *
 * Unified top-down content space. The insets are part of it, so they scroll with the rows:
 * - Normal (`!inverted`): `rowTop(i) = insets.top + topPad + prefixSum(i)`, where
 *   `topPad = alignToEnd && total < viewport ? viewport - total : 0`.
 * - Inverted (`inverted`): `rowTop(i) = contentHeight - insets.bottom - prefixSum(i + 1)` so row 0 sits
 *   at the bottom (`scrollY == maxScroll`), older rows stack upward, and anchor preservation uses
 *   the identical invariant (`oldRowTop < scrollY => scrollY += delta`).
 */
export function createTimelineLayout({
  count = 0,
  estimatedHeight = 48,
  dynamic = false,
  stickyToBottom = false,
  alignToEnd = false,
  inverted = false,
  overscan = 1,
} = {}) {
  const heights = createHeightIndex(count, estimatedHeight);
  const keyedHeights = new Map();

  let itemCount = Math.max(0, count | 0);
  let estH = Math.max(1, Number(estimatedHeight) || 1);
  let isDynamic = Boolean(dynamic);
  let isSticky = Boolean(stickyToBottom);
  let isAlignEnd = Boolean(alignToEnd);
  let isInverted = Boolean(inverted);
  let overscanVp = Math.max(0, Number(overscan) || 0);
  let viewportHeight = 0;
  let insets = NO_LIST_INSETS;
  let scrollY = 0;
  let isPinnedToBottom = isSticky;
  let initializedSticky = false;
  let lastFirstKey;
  let lastCount = itemCount;
  let lastDataRef = null;
  let lastConfigSig = '';

  function totalHeight() {
    return insets.top + heights.totalHeight() + insets.bottom;
  }

  function contentHeight() {
    const total = totalHeight();
    return isAlignEnd || isInverted ? Math.max(total, viewportHeight) : total;
  }

  function maxScroll() {
    return Math.max(0, contentHeight() - viewportHeight);
  }

  function isAtEnd(y = scrollY) {
    const ms = maxScroll();
    return ms <= 0.5 || ms - y <= STICKY_BOTTOM_THRESHOLD;
  }

  /** What is before row 0 when not inverted: the inset, and the free space of a short list at the end. */
  function lead(vh) {
    return insets.top + (isAlignEnd ? Math.max(0, vh - totalHeight()) : 0);
  }

  function rowTop(row) {
    if (isInverted) {
      return Math.max(0, contentHeight() - insets.bottom - heights.prefixSum(row + 1));
    }
    return lead(viewportHeight) + heights.prefixSum(row);
  }

  function rowHeight(row) {
    return heights.rowHeight(row);
  }

  function scrollEvent() {
    return {
      scrollOffset: scrollY,
      contentHeight: contentHeight(),
      viewportHeight,
      isAtEnd: isAtEnd(scrollY),
    };
  }

  function setViewport(nextViewportHeight, nextInsets = insets) {
    const vh = Math.max(0, Number(nextViewportHeight) || 0);
    const prevMax = maxScroll();
    viewportHeight = vh;
    insets = nextInsets;
    const nextMax = maxScroll();
    if ((isSticky || isInverted) && !initializedSticky && vh > 0 && itemCount > 0) {
      scrollY = nextMax;
      if (isSticky) isPinnedToBottom = true;
      initializedSticky = true;
    } else if (isSticky && isPinnedToBottom && vh > 0) {
      scrollY = nextMax;
    } else if (scrollY > nextMax || (prevMax > 0 && scrollY < 0)) {
      scrollY = Math.max(0, Math.min(nextMax, scrollY));
    }
    return scrollY;
  }

  function syncConfig({
    data,
    keyExtractor,
    estimatedHeight: nextEst,
    dynamic: nextDynamic,
    stickyToBottom: nextSticky,
    alignToEnd: nextAlign,
    inverted: nextInverted,
    overscan: nextOverscan,
  }) {
    const sig = `${data.length}|${nextEst}|${Boolean(nextDynamic)}|${Boolean(nextSticky)}|${Boolean(nextAlign)}|${Boolean(nextInverted)}|${nextOverscan}`;
    // Idempotent guard for React StrictMode / concurrent re-renders with unchanged inputs.
    if (data === lastDataRef && sig === lastConfigSig) {
      return { scrollY, contentHeight: contentHeight(), maxScroll: maxScroll() };
    }
    const nextCount = data.length;
    const oldContent = contentHeight();
    const oldCount = itemCount;
    const firstKey = nextCount > 0 && keyExtractor ? keyExtractor(data[0], 0) : undefined;
    const prependedAtZero =
      oldCount > 0 && nextCount > oldCount && lastFirstKey !== undefined && firstKey !== lastFirstKey;

    const wasSticky = isSticky;
    const wasInverted = isInverted;
    estH = Math.max(1, Number(nextEst) || 1);
    isDynamic = Boolean(nextDynamic);
    isSticky = Boolean(nextSticky);
    isAlignEnd = Boolean(nextAlign);
    isInverted = Boolean(nextInverted);
    overscanVp = Math.max(0, Number(nextOverscan) || 0);
    itemCount = nextCount;

    if (isSticky && !wasSticky) {
      isPinnedToBottom = true;
      initializedSticky = false;
    } else if (!isSticky) {
      isPinnedToBottom = false;
    }
    if (isInverted && !wasInverted) {
      initializedSticky = false;
    }

    // Re-sync heights: fast-path append when key[0] didn't shift, otherwise re-hydrate by key.
    if (isDynamic && keyExtractor && keyedHeights.size > 0) {
      heights.resize(nextCount, estH, true, (i) => keyedHeights.get(keyExtractor(data[i], i)));
    } else {
      heights.resize(nextCount, estH, isDynamic);
    }

    const newContent = contentHeight();
    const newMax = maxScroll();

    if (nextCount === 0) {
      scrollY = 0;
    } else if ((isSticky || isInverted) && !initializedSticky && viewportHeight > 0) {
      scrollY = newMax;
      if (isSticky) isPinnedToBottom = true;
      initializedSticky = true;
    } else if (isSticky && isPinnedToBottom && nextCount > oldCount) {
      scrollY = newMax;
    } else if (!isInverted && prependedAtZero && !isPinnedToBottom) {
      // Older history prepended at index 0 in normal chronological mode: preserve viewport anchor.
      const added = Math.max(0, newContent - oldContent);
      scrollY = Math.max(0, Math.min(newMax, scrollY + added));
    } else if (isInverted && nextCount > oldCount && !prependedAtZero && !isPinnedToBottom) {
      // Older history appended at the end of an inverted list (physically at top): preserve anchor.
      const added = Math.max(0, newContent - oldContent);
      scrollY = Math.max(0, Math.min(newMax, scrollY + added));
    } else {
      scrollY = Math.max(0, Math.min(newMax, scrollY));
    }

    lastFirstKey = firstKey;
    lastCount = nextCount;
    lastDataRef = data;
    lastConfigSig = sig;
    return { scrollY, contentHeight: newContent, maxScroll: newMax };
  }

  function measureRow(row, key, measuredHeight) {
    if (!isDynamic || row < 0 || row >= itemCount || !Number.isFinite(measuredHeight) || measuredHeight <= 0) {
      return { changed: false, scrollY, delta: 0 };
    }
    const oldTop = rowTop(row);
    const delta = heights.setMeasured(row, measuredHeight);
    if (delta === 0) return { changed: false, scrollY, delta: 0 };
    if (key !== undefined) keyedHeights.set(key, Math.max(1, measuredHeight));
    const newMax = maxScroll();
    if (isSticky && isPinnedToBottom) {
      scrollY = newMax;
    } else if (oldTop < scrollY) {
      scrollY = Math.max(0, Math.min(newMax, scrollY + delta));
    } else {
      scrollY = Math.max(0, Math.min(newMax, scrollY));
    }
    return { changed: true, scrollY, delta };
  }

  function onUserScroll(nextScrollY) {
    const ms = maxScroll();
    scrollY = Math.max(0, Math.min(ms, Number(nextScrollY) || 0));
    if (isSticky) {
      isPinnedToBottom = isAtEnd(scrollY);
      initializedSticky = true;
    } else if (isInverted) {
      initializedSticky = true;
    }
    return scrollEvent();
  }

  function scrollToOffset(offset) {
    const ms = maxScroll();
    scrollY = Math.max(0, Math.min(ms, Number(offset) || 0));
    if (isSticky) {
      isPinnedToBottom = isAtEnd(scrollY);
      initializedSticky = true;
    } else if (isInverted) {
      initializedSticky = true;
    }
    return scrollY;
  }

  function scrollToEnd() {
    scrollY = maxScroll();
    if (isSticky) {
      isPinnedToBottom = true;
      initializedSticky = true;
    }
    return scrollY;
  }

  function scrollToIndex(index) {
    if (itemCount === 0) return 0;
    const clampedIdx = Math.max(0, Math.min(itemCount - 1, index | 0));
    const top = rowTop(clampedIdx);
    const target = isInverted ? Math.max(0, top + rowHeight(clampedIdx) - viewportHeight) : top;
    return scrollToOffset(target);
  }

  function visibleRange() {
    if (itemCount === 0) return { start: 0, end: 0 };
    const vh = viewportHeight || 800;
    const pad = vh * overscanVp;
    if (isInverted) {
      const ch = contentHeight() - insets.bottom;
      const distBottomStart = Math.max(0, ch - (scrollY + vh + pad));
      const distBottomEnd = Math.max(0, ch - Math.max(0, scrollY - pad));
      const start = Math.max(0, heights.rowAtOffset(distBottomStart));
      const end = Math.min(itemCount, heights.rowAtOffset(distBottomEnd) + 1);
      return { start, end };
    }
    const topPad = lead(vh);
    const relStart = Math.max(0, scrollY - pad - topPad);
    const relEnd = Math.max(0, scrollY + vh + pad - topPad);
    const start = Math.max(0, heights.rowAtOffset(relStart));
    const end = relEnd <= 0 ? 0 : Math.min(itemCount, heights.rowAtOffset(relEnd) + 1);
    return { start, end };
  }

  return {
    get count() {
      return itemCount;
    },
    get scrollY() {
      return scrollY;
    },
    get viewportHeight() {
      return viewportHeight;
    },
    get insets() {
      return insets;
    },
    get isPinnedToBottom() {
      return isPinnedToBottom;
    },
    get lastCount() {
      return lastCount;
    },
    totalHeight,
    contentHeight,
    /** The content without the insets, which the browser adds itself as the padding of the box. */
    rowsHeight: () => contentHeight() - insets.top - insets.bottom,
    maxScroll,
    isAtEnd,
    rowTop,
    rowHeight,
    scrollEvent,
    setViewport,
    syncConfig,
    measureRow,
    onUserScroll,
    scrollToOffset,
    scrollToEnd,
    scrollToIndex,
    visibleRange,
    // Timelines key the visible range by item, or by relative position
    // when the caller opts into recycling component state.
    slotRange(initialCount) {
      return viewportHeight > 0 ? visibleRange() : { start: 0, end: Math.min(itemCount, initialCount) };
    },
    /** One key per rendered row: the row's own, or its place with `recycleItems`. A renderer drops or
     * doubles siblings with equal keys, so each later row of a key gets a number as well. */
    slotKeys({ start, end }, keyExtractor, recycleItems) {
      const seen = new Map();
      const keys = [];
      for (let i = start; i < end; i++) {
        const key = recycleItems ? String(i - start) : listRowKey(keyExtractor, lastDataRef[i], i);
        const twins = seen.get(key) ?? 0;
        seen.set(key, twins + 1);
        keys.push(twins ? key + '\0' + twins : key);
      }
      return keys;
    },
  };
}
