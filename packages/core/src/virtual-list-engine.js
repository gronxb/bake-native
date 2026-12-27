// Pure, framework-agnostic dynamic-height & chat-timeline layout engine for <List>.
// Shared by @bake-native/react and @bake-native/octane on Web and pinned to the exact same
// coordinate system & scroll-anchor invariants as GPUI (Rust), UIKit (Swift), and Android (Kotlin).

import { createEmptyRows } from './list-empty-rows.js';
import { rowAfterEdits, rowsChangeBetween, rowThatStays } from './list-place.js';
import { listRowEdits } from './list-row-edits.js';
import { listRowKey } from './list-slot-pool.js';
import { STICKY_BOTTOM_THRESHOLD } from './list-contract.js';
import { createListBox } from './web-list-box.js';
import { onReaderInput } from './web-list-reader.js';

/**
 * Fenwick tree (Binary Indexed Tree) storing per-row height deltas from `defaultHeight`.
 * Provides O(log N) prefix sums, O(log N) height updates, and O(log^2 N) offset lookup.
 */
export function createHeightIndex(count, defaultHeight) {
  let dh = Math.max(1, Number(defaultHeight) || 1);
  let n = Math.max(0, count | 0);
  let deltas = new Float64Array(n);
  let bit = new Float64Array(n + 1);
  let emptyRows = 0;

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
    return dh + deltas[row];
  }

  function totalHeight() {
    return prefixSum(n);
  }

  function setMeasured(row, height) {
    if (row < 0 || row >= n || !Number.isFinite(height)) return 0;
    const nextH = Math.max(0, height);
    const curH = rowHeight(row);
    const diff = nextH - curH;
    // Half a pixel is no change, unless the row gets a height at all, or loses it.
    if (Math.abs(diff) <= 0.5 && (nextH === 0) === (curH === 0)) return 0;
    emptyRows += (nextH === 0) - (curH === 0);
    deltas[row] = nextH - dh;
    bitAdd(row + 1, diff);
    return diff;
  }

  function resize(newCount, newDefaultHeight, dynamic, keyHeightsForIndex) {
    const nextN = Math.max(0, newCount | 0);
    const nextDh = Math.max(1, Number(newDefaultHeight) || 1);
    // Another estimate changes nothing for a row that was measured. Only its key says which one that is.
    if (!dynamic || (Math.abs(nextDh - dh) > 0.01 && !keyHeightsForIndex)) {
      dh = nextDh;
      n = nextN;
      emptyRows = 0;
      deltas = new Float64Array(n);
      bit = new Float64Array(n + 1);
      return;
    }
    const nextDeltas = new Float64Array(nextN);
    let nextEmpty = 0;
    if (keyHeightsForIndex) {
      dh = nextDh;
      for (let i = 0; i < nextN; i++) {
        const cached = keyHeightsForIndex(i);
        if (cached === undefined) continue;
        nextDeltas[i] = cached - dh;
        if (cached === 0) nextEmpty++;
      }
    } else {
      const keep = Math.min(n, nextN);
      for (let i = 0; i < keep; i++) nextDeltas[i] = deltas[i];
      if (emptyRows > 0) for (let i = 0; i < keep; i++) if (deltas[i] === -dh) nextEmpty++;
    }
    n = nextN;
    deltas = nextDeltas;
    emptyRows = nextEmpty;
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
    /** How many rows are measured with a height of 0. */
    get emptyRows() {
      return emptyRows;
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

/** Gives the smooth scroll of `node` to `goal` its new goal `top`. Returns the goal it has now, or null when it is
 * there. The browser cuts a goal off where the content ends, so one that needs the content of the next render waits. */
export function moveSmoothScroll(node, goal, top) {
  if (Math.abs(goal - top) <= 0.5 || top > node.scrollHeight - node.clientHeight + 1) return goal;
  node.scrollTo({ top, behavior: 'smooth' });
  return Math.abs((node.scrollTop || 0) - top) > 1 ? top : null;
}

const AT_START = 'start';
const AT_END = 'end';

/** A row is in view with more than this much of it, and a closed one this near to an edge is at the edge. The browser
 * rounds the offset, so half a px of a row is nothing. A little more: a place is a sum of many heights. */
const EDGE = 0.51;

/**
 * Pure dynamic-height & chat-timeline layout engine.
 *
 * Unified top-down content space. The padding of the List is part of it and scrolls with the rows:
 * - Normal (`!inverted`): `rowTop(i) = paddingTop + free + prefixSum(i)`, where
 *   `free = alignToEnd && total < viewport ? viewport - total : 0`.
 * - Inverted (`inverted`): `rowTop(i) = contentHeight - paddingBottom - prefixSum(i + 1)` so row 0 sits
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
  const emptyRows = createEmptyRows();
  // The rows that have an element, in their order.
  let shownRows = [];

  let itemCount = Math.max(0, count | 0);
  let estH = Math.max(1, Number(estimatedHeight) || 1);
  let isDynamic = Boolean(dynamic);
  let isSticky = Boolean(stickyToBottom);
  let isAlignEnd = Boolean(alignToEnd);
  let isInverted = Boolean(inverted);
  // The app scrolled to an offset or a row: the upper edge holds, also in a `stickyToBottom` list. That ends
  // when the reader scrolls, and when rows came or went between the row there and the one that keeps its place.
  let holdsTop = false;
  // The row that the app scrolls to, or `AT_END`, until the rows there have their real heights. Before that the
  // offset is only as good as the estimates.
  let goal = null;
  let overscanVp = Math.max(0, Number(overscan) || 0);
  let viewportHeight = 0;
  let paddingTop = 0;
  let paddingBottom = 0;
  let scrollY = 0;
  // Where the last render would stand if its rows did not end before that. The box that it brings can make place again.
  let beyondEnd = null;
  // A render goes from its config over the heights of its rows to its box.
  let isRendering = false;
  let isPinnedToBottom = isSticky;
  let initializedSticky = false;
  let lastCount = itemCount;
  let lastDataRef = null;
  let keyOf;
  let lastConfigSig = '';

  function totalHeight() {
    return paddingTop + heights.totalHeight() + paddingBottom;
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

  function rowTop(row) {
    if (isInverted) {
      return Math.max(0, contentHeight() - paddingBottom - heights.prefixSum(row + 1));
    }
    return beforeRows(viewportHeight) + heights.prefixSum(row);
  }

  /** What is above row 0 when it is the highest one: the padding, and the free space of a short list at its end. */
  function beforeRows(viewport) {
    return paddingTop + (isAlignEnd ? Math.max(0, viewport - totalHeight()) : 0);
  }

  function rowHeight(row) {
    return heights.rowHeight(row);
  }

  function offsetOf(place) {
    if (place === AT_END) return maxScroll();
    const top = rowTop(place);
    const target = isInverted ? top + rowHeight(place) - viewportHeight : top;
    return Math.max(0, Math.min(maxScroll(), target));
  }

  const isEmpty = (row) => rowHeight(row) === 0;
  const isMeasured = (row) =>
    !isDynamic ||
    (keyOf !== undefined &&
      keyedHeights.has(keyOf(lastDataRef[row], row)) &&
      !(isEmpty(row) && emptyRows.isGuess(row)));

  /** Goes on to the goal with the heights known now. It is over when each row in view there is measured. */
  function followGoal() {
    scrollY = offsetOf(goal);
    if (isSticky) isPinnedToBottom = isAtEnd(scrollY);
    if (!(viewportHeight > 0)) return;
    let { first, last } = rowsInView();
    // The empty rows at the edges count too: the goal can be one of them.
    while (first > 0 && isEmpty(first - 1)) first--;
    while (last + 1 < itemCount && isEmpty(last + 1)) last++;
    for (let row = first; row <= last; row++) if (!isMeasured(row)) return;
    goal = null;
  }

  function scrollEvent() {
    return {
      scrollOffset: scrollY,
      contentHeight: contentHeight(),
      viewportHeight,
      isAtEnd: isAtEnd(scrollY),
    };
  }

  const box = createListBox();
  const takeBox = (changed) => {
    if (changed) setViewport(box.height, box.above, box.below);
    return changed;
  };

  /** The render is there: only its rows with its box say where the content ends. */
  function renderedBox(node, className, style) {
    const wanted = beyondEnd;
    beyondEnd = null;
    isRendering = false;
    const changed = box.rendered(node, className, style);
    if (changed && wanted !== null) scrollY = wanted;
    return takeBox(changed);
  }

  /** Another padding keeps the offset, as in a browser, unless the list follows its end or now ends before it. */
  function setViewport(nextViewportHeight, top = paddingTop, bottom = paddingBottom) {
    const vh = Math.max(0, Number(nextViewportHeight) || 0);
    const prevMax = maxScroll();
    viewportHeight = vh;
    paddingTop = top;
    paddingBottom = bottom;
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
    if (goal !== null) followGoal();
    return scrollY;
  }

  /** The goal in new data. A list at its start stays there, and one that went to its end has another end now. */
  function goalIn(data, keyExtractor, stays) {
    if (goal === AT_END || stays === AT_START || isPinnedToBottom) return null;
    if (!lastDataRef || !keyExtractor) return null;
    const row = rowAfterEdits(listRowEdits(lastDataRef, data, keyExtractor, goal + 1), goal);
    return row < 0 ? null : row;
  }

  /** What holds its place through new data: the start of the list, or a visible row as
   * `[old index, new index, distance from the top of the viewport]`. Null when no visible row stays.
   * `sticky` is the `stickyToBottom` of the new render: its rows are measured by that rule too. */
  function placeToKeep(data, keyExtractor, sticky) {
    if (!lastDataRef?.length || !(viewportHeight > 0)) return null;
    if (isInverted || sticky ? maxScroll() - scrollY <= 0.5 : scrollY <= 0) {
      holdsTop = false;
      return AT_START;
    }
    const { first, last } = rowsInView();
    const edits = keyExtractor ? listRowEdits(lastDataRef, data, keyExtractor, last + 1) : null;
    // Without keys a row is its number, so those past the new end are gone.
    const lastOne = Math.min(last, lastDataRef.length - 1, edits ? Infinity : data.length - 1);
    const row = rowThatStays(edits, first, lastOne, sticky && !isInverted, isEmpty);
    if (holdsTop) {
      const upper = heights.rowAtOffset(scrollY - rowTop(0) + EDGE);
      holdsTop = row !== null && !rowsChangeBetween(edits, upper, row[0]);
    }
    return row && [...row, rowTop(row[0]) - scrollY];
  }

  /** The rows with a part in the viewport, without the overscan. */
  function rowsInView() {
    if (isInverted) {
      const end = contentHeight() - paddingBottom - scrollY;
      return { first: heights.rowAtOffset(end - viewportHeight), last: rowBefore(end) };
    }
    const start = scrollY - rowTop(0);
    return { first: heights.rowAtOffset(start), last: rowBefore(start + viewportHeight) };
  }

  /** The last row that begins before `offset`. */
  function rowBefore(offset) {
    const row = Math.min(itemCount - 1, heights.rowAtOffset(offset));
    return row > 0 && heights.prefixSum(row) >= offset ? row - 1 : row;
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
    isRendering = true;
    const sig = `${data.length}|${nextEst}|${Boolean(nextDynamic)}|${Boolean(nextSticky)}|${Boolean(nextAlign)}|${Boolean(nextInverted)}|${nextOverscan}`;
    // Idempotent guard for React StrictMode / concurrent re-renders with unchanged inputs.
    if (data === lastDataRef && sig === lastConfigSig) {
      return { scrollY, contentHeight: contentHeight(), maxScroll: maxScroll() };
    }
    const nextCount = data.length;
    const stays = data === lastDataRef ? null : placeToKeep(data, keyExtractor, Boolean(nextSticky));
    if (goal !== null && data !== lastDataRef) {
      goal = goalIn(data, keyExtractor, stays);
      // The list goes on to the row of the app, so its upper edge still holds.
      if (goal !== null) holdsTop = true;
    }
    beyondEnd = null;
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
    } else if (isSticky ? isPinnedToBottom : isInverted && stays === AT_START) {
      scrollY = newMax;
    } else if (goal !== null && isSticky && viewportHeight > 0) {
      // Such a list kept the place of its lowest row, and the goal is another one.
      scrollY = offsetOf(goal);
    } else {
      const target = Array.isArray(stays) ? rowTop(stays[1]) - stays[2] : scrollY;
      scrollY = Math.max(0, Math.min(newMax, target));
      if (target > newMax) beyondEnd = target;
    }

    if (data !== lastDataRef) emptyRows.keepOnly(lastDataRef, keyOf, data, keyExtractor);
    lastCount = nextCount;
    lastDataRef = data;
    keyOf = keyExtractor;
    lastConfigSig = sig;
    return { scrollY, contentHeight: newContent, maxScroll: newMax };
  }

  /** Whether the offset goes along with a new height of `row` in a list at `from`, so that the rows in view stay. */
  function pushesContent(row, isMeasured, from) {
    const top = rowTop(row);
    const bottom = top + rowHeight(row);
    // A row without a height at the edge where the list starts is not in view, unless the list is at its start.
    if (rowHeight(row) === 0) {
      if (isInverted || (isSticky && !holdsTop)) {
        return bottom < from + viewportHeight - EDGE || maxScroll() - from <= 0.5;
      }
      return from > 0 && top <= from + EDGE;
    }
    // From its end a list holds lower edges. A row that the lower edge cuts grows below the reader.
    if (isInverted || (isSticky && !holdsTop)) return bottom <= from + viewportHeight + EDGE;
    // The estimate of a row was never on the screen, so its first height moves nothing below it. A
    // row that grows later keeps its own top, where it is the first one in view.
    return top < from && !(isMeasured && bottom > from + EDGE);
  }

  /** Whether `row` still is the one with `key`. */
  function hasRow(row, key) {
    return row < itemCount && (!keyOf || keyOf(lastDataRef[row], row) === key);
  }

  /** An empty row grew: the empty rows next to it that have no element may have grown with it. */
  function guessRunAround(row) {
    const shown = new Set(shownRows);
    emptyRows.forget(row);
    for (const step of [-1, 1]) {
      for (let r = row + step; r >= 0 && r < itemCount && rowHeight(r) === 0; r += step) {
        if (!shown.has(r)) emptyRows.forget(r);
      }
    }
  }

  /** Takes the height of a row. `changed` says that the List has to render again. */
  function measureRow(row, key, measuredHeight) {
    if (!isDynamic || row < 0 || row >= itemCount || !(measuredHeight >= 0 && measuredHeight < Infinity)) {
      return { changed: false, scrollY, delta: 0 };
    }
    // The first height of a row corrects an estimate. The end that limited this render moves with it, not the reader.
    const isKnown = keyedHeights.has(key);
    const from = (isKnown ? beyondEnd : null) ?? scrollY;
    const pushes = pushesContent(row, isKnown, from);
    const wasEmpty = rowHeight(row) === 0;
    const delta = heights.setMeasured(row, measuredHeight);
    let askedAgain = false;
    if (rowHeight(row) === 0) {
      askedAgain = emptyRows.guessesWait && emptyRows.isGuess(row);
      emptyRows.measure(row);
    } else if (wasEmpty) guessRunAround(row);
    // Also a height equal to the estimate is a measured one.
    if (key !== undefined && (delta !== 0 || !keyedHeights.has(key))) keyedHeights.set(key, rowHeight(row));
    if (goal !== null) {
      followGoal();
      return { changed: delta !== 0 || askedAgain, scrollY, delta };
    }
    if (delta === 0) return { changed: askedAgain, scrollY, delta: 0 };
    const newMax = maxScroll();
    if (isSticky && isPinnedToBottom) {
      scrollY = newMax;
    } else {
      const target = pushes ? from + delta : from;
      scrollY = Math.max(0, Math.min(newMax, target));
      if (isKnown) beyondEnd = isRendering && target > newMax ? target : null;
      else if (beyondEnd !== null) beyondEnd += target - from;
    }
    return { changed: true, scrollY, delta };
  }

  function onUserScroll(nextScrollY) {
    const ms = maxScroll();
    const from = scrollY;
    beyondEnd = null;
    scrollY = Math.max(0, Math.min(ms, Number(nextScrollY) || 0));
    // The browser rounds the offset that it was given, and reports that one too.
    if (Math.abs(scrollY - from) > 1) {
      holdsTop = false;
      goal = null;
    }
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
    beyondEnd = null;
    scrollY = Math.max(0, Math.min(ms, Number(offset) || 0));
    goal = null;
    holdsTop = true;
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
    return goTo(AT_END);
  }

  function goTo(place) {
    goal = place;
    followGoal();
    return scrollY;
  }

  function scrollToIndex(index) {
    if (itemCount === 0) return 0;
    const clampedIdx = Math.max(0, Math.min(itemCount - 1, index | 0));
    scrollToOffset(offsetOf(clampedIdx));
    return goTo(clampedIdx);
  }

  function visibleRange() {
    if (itemCount === 0) return { start: 0, end: 0 };
    const vh = viewportHeight || 800;
    const pad = vh * overscanVp;
    if (isInverted) {
      const ch = contentHeight() - paddingBottom;
      const distBottomStart = Math.max(0, ch - (scrollY + vh + pad));
      const distBottomEnd = Math.max(0, ch - Math.max(0, scrollY - pad));
      const start = Math.max(0, heights.rowAtOffset(distBottomStart));
      const end = Math.min(itemCount, heights.rowAtOffset(distBottomEnd) + 1);
      return { start, end };
    }
    const above = beforeRows(vh);
    const relStart = Math.max(0, scrollY - pad - above);
    const relEnd = Math.max(0, scrollY + vh + pad - above);
    const start = Math.max(0, heights.rowAtOffset(relStart));
    const end = relEnd <= 0 ? 0 : Math.min(itemCount, heights.rowAtOffset(relEnd) + 1);
    return { start, end };
  }

  function emptyRowsToShow(start, end, limit) {
    const runs = [];
    for (let from = start; from < end; from++) {
      if (rowHeight(from) > 0) continue;
      let to = from + 1;
      while (to < end && rowHeight(to) === 0) to++;
      const top = rowTop(from);
      // Between the viewport and the start of the list the last row of a run is the nearest one.
      const fromEnd = isInverted
        ? top >= scrollY + viewportHeight - EDGE && maxScroll() - scrollY > 0.5
        : top <= scrollY + EDGE && scrollY > 0;
      runs.push({
        from,
        to,
        distance: Math.max(0, scrollY - top, top - scrollY - viewportHeight),
        fromEnd,
      });
      from = to;
    }
    return emptyRows.choose(runs, Math.max(1, limit));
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
    get paddingTop() {
      return paddingTop;
    },
    get paddingBottom() {
      return paddingBottom;
    },
    get isPinnedToBottom() {
      return isPinnedToBottom;
    },
    get lastCount() {
      return lastCount;
    },
    totalHeight,
    contentHeight,
    maxScroll,
    isAtEnd,
    rowTop,
    // In the page the padding is the browser's: the rows and their room are measured from inside it.
    rowTopInside: (row) => rowTop(row) - paddingTop,
    heightInside: () => contentHeight() - paddingTop - paddingBottom,
    rowHeight,
    scrollEvent,
    setViewport,
    syncConfig,
    hasRow,
    measureRow,
    onUserScroll,
    scrollToOffset,
    scrollToEnd,
    scrollToIndex,
    visibleRange,
    moveSmoothScroll,
    onReaderInput,
    /** The element was rendered with this class and this style. Whether the viewport or the padding changed. */
    renderedBox,
    /** Reads the box before a scroll of the app, which goes by the padding of now. */
    readBox: (node) => takeBox(box.read(node)),
    /** Reads the box at the first event of a scroll, before the offset is taken. Whether it changed. */
    scrollStarts: (node, event) => box.startsScroll(event) && takeBox(box.read(node)),
    /** Calls `run` when something other than a render or a scroll changed the viewport or the padding. Returns how to stop. */
    watchBox: (node, run) => box.watch(node, () => takeBox(box.read(node)) && run()),
    /** The rows that get an element, in their order: those near the viewport, but at most `initialCount` empty ones. */
    slotRows(initialCount) {
      const { start, end } = viewportHeight > 0 ? visibleRange() : { start: 0, end: Math.min(itemCount, initialCount) };
      const chosen = heights.emptyRows > 0 ? emptyRowsToShow(start, end, initialCount) : null;
      const rows = [];
      for (let i = start; i < end; i++) if (!chosen || rowHeight(i) > 0 || chosen.has(i)) rows.push(i);
      return (shownRows = rows);
    },
    /** One key per rendered row: the row's own, or its place with `recycleItems`. A renderer drops or
     * doubles siblings with equal keys, so each later row of a key gets a number as well. */
    slotKeys(rows, keyExtractor, recycleItems) {
      const seen = new Map();
      return rows.map((row, place) => {
        const key = recycleItems ? String(place) : listRowKey(keyExtractor, lastDataRef[row], row);
        const twins = seen.get(key) ?? 0;
        seen.set(key, twins + 1);
        return twins ? key + '\0' + twins : key;
      });
    },
  };
}
