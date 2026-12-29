// Pure, framework-agnostic shortest-column masonry layout engine for `<List layout="masonry" />` on the web.
// Shared by @bake-native/react and @bake-native/octane on Web and pinned to the exact same
// shortest-column placement, gap, and scroll-anchor invariants as GPUI (Rust), UIKit (Swift), and Android (Kotlin).

import { createListVisibility } from './list-visibility.js';
import { STICKY_BOTTOM_THRESHOLD } from './list-contract.js';
import { rowAfterEdits, rowThatStays } from './list-place.js';
import { listRowEdits } from './list-row-edits.js';
import { listRowKey } from './list-slot-pool.js';
import { moveSmoothScroll } from './virtual-list-engine.js';
import { onReaderInput } from './web-list-reader.js';

const AT_START = 'start';
const AT_END = 'end';
const EDGE = 0.51;

function clampColumns(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(64, Math.floor(n));
}

function clampGap(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Pure shortest-column masonry layout engine.
 *
 * Placement rules (aligned with Legend List v4 Masonry):
 * - Every new or unmeasured card is placed into the shortest column (ties broken by smallest column index).
 * - When a card is measured for the first time, its measured height replaces the estimate and unmeasured
 *   cards below it rebalance into the shortest columns; measured cards lock their column.
 * - Later height changes keep every measured card in its column and shift only the cards below it in that column.
 * - Changing `numColumns` unlocks all columns and reflows cleanly while keeping the topmost visible card anchored.
 * - Per-column sorted item arrays enable O(C * log(N / C) + K) viewport visibility queries.
 */
export function createMasonryLayout({
  count = 0,
  estimatedHeight = 200,
  dynamic = true,
  numColumns = 2,
  columnGap = 0,
  rowGap = 0,
  overscan = 1,
  isFullWidth,
} = {}) {
  let itemCount = Math.max(0, count | 0);
  let estH = Math.max(1, Number(estimatedHeight) || 1);
  let isDynamic = Boolean(dynamic);
  let cols = clampColumns(numColumns);
  let colGap = clampGap(columnGap);
  let rGap = clampGap(rowGap);
  let overscanVp = Math.max(0, Number(overscan) || 0);

  let viewportWidth = 0;
  let viewportHeight = 0;
  let scrollY = 0;
  let goal = null;
  let lastCount = itemCount;
  let lastDataRef = null;
  let lastIsFullWidth = isFullWidth;
  let keyOf;
  let lastConfigSig = '';

  let heights = new Float64Array(itemCount);
  let measured = new Uint8Array(itemCount);
  let fullWidth = new Uint8Array(itemCount);
  let assignedCol = new Int16Array(itemCount);
  let itemCol = new Int16Array(itemCount);
  let itemTop = new Float64Array(itemCount);
  let colEnd = new Float64Array(cols);
  let colNextY = new Float64Array(cols);
  let columnItems = Array.from({ length: cols }, () => []);
  let totalH = 0;

  const keyedHeights = new Map();

  heights.fill(estH);
  assignedCol.fill(-1);

  function computeFullWidth(data, fn, nextCount) {
    const next = new Uint8Array(nextCount);
    if (typeof fn === 'function') {
      for (let i = 0; i < nextCount; i++) {
        if (fn(data[i], i)) next[i] = 1;
      }
    }
    return next;
  }

  function columnWidth() {
    if (cols <= 1) return Math.max(0, viewportWidth);
    return Math.max(0, (viewportWidth - (cols - 1) * colGap) / cols);
  }

  function columnLeft(col) {
    if (cols <= 1 || col <= 0) return 0;
    return col * (columnWidth() + colGap);
  }

  function pickShortestColumn() {
    let best = 0;
    let bestY = colEnd[0];
    for (let c = 1; c < cols; c++) {
      if (colEnd[c] < bestY - 1e-4) {
        bestY = colEnd[c];
        best = c;
      }
    }
    return best;
  }

  function placeItem(i) {
    const h = heights[i];
    if (fullWidth[i] === 1) {
      const ends = h > 0 ? colNextY : colEnd;
      let top = 0;
      let maxCol = 0;
      for (let c = 0; c < cols; c++) {
        if (ends[c] > top) {
          top = ends[c];
          maxCol = c;
        }
      }
      itemCol[i] = 0;
      itemTop[i] = top;
      if (h > 0) {
        const bottom = top + h;
        for (let c = 0; c < cols; c++) {
          columnItems[c].push(i);
          colEnd[c] = bottom;
          colNextY[c] = bottom + rGap;
        }
        if (bottom > totalH) totalH = bottom;
      } else {
        // Keep zero-height spanning rows only in the tallest column so every column stays monotonic.
        columnItems[maxCol].push(i);
      }
      return;
    }
    let c = assignedCol[i];
    if (c < 0 || c >= cols) {
      c = pickShortestColumn();
    }
    const top = h > 0 ? colNextY[c] : colEnd[c];
    itemCol[i] = c;
    itemTop[i] = top;
    columnItems[c].push(i);
    if (h > 0) {
      const bottom = top + h;
      colEnd[c] = bottom;
      colNextY[c] = bottom + rGap;
      if (bottom > totalH) totalH = bottom;
    }
  }

  function recomputeAll() {
    colEnd = new Float64Array(cols);
    colNextY = new Float64Array(cols);
    columnItems = Array.from({ length: cols }, () => []);
    totalH = 0;
    for (let i = 0; i < itemCount; i++) {
      placeItem(i);
    }
  }

  recomputeAll();

  function totalHeight() {
    return totalH;
  }

  function contentHeight() {
    return totalH;
  }

  function maxScroll() {
    return Math.max(0, totalH - viewportHeight);
  }

  function isAtEnd(y = scrollY) {
    const ms = maxScroll();
    return ms <= 0.5 || ms - y <= STICKY_BOTTOM_THRESHOLD;
  }

  function rowTop(row) {
    if (row < 0 || row >= itemCount) return 0;
    return itemTop[row];
  }

  function rowHeight(row) {
    if (row < 0 || row >= itemCount) return estH;
    return heights[row];
  }

  function isFullWidthRow(row) {
    return row >= 0 && row < itemCount && fullWidth[row] === 1;
  }

  function itemColumn(row) {
    if (row < 0 || row >= itemCount) return 0;
    return itemCol[row];
  }

  function itemLeft(row) {
    if (isFullWidthRow(row)) return 0;
    return columnLeft(itemColumn(row));
  }

  function itemWidth(row) {
    if (isFullWidthRow(row)) return Math.max(0, viewportWidth);
    return columnWidth();
  }

  /** First item in column `c` whose bottom edge is strictly greater than `minY`. */
  function firstInColumn(list, minY) {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const idx = list[mid];
      if (itemTop[idx] + heights[idx] <= minY) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function itemsInBand(minY, maxY) {
    if (itemCount === 0 || maxY < minY) return [];
    const out = [];
    for (let c = 0; c < cols; c++) {
      const list = columnItems[c];
      let pos = firstInColumn(list, minY);
      while (pos < list.length) {
        const idx = list[pos];
        if (itemTop[idx] >= maxY && heights[idx] > 0) break;
        if (itemTop[idx] > maxY) break;
        out.push(idx);
        pos++;
      }
    }
    out.sort((a, b) => a - b);
    if (out.length > 1) {
      let write = 1;
      for (let read = 1; read < out.length; read++) {
        if (out[read] !== out[write - 1]) out[write++] = out[read];
      }
      out.length = write;
    }
    return out;
  }

  /** Choose the topmost visible item (smallest `top`, tie-broken by index) as scroll anchor. */
  function topVisibleAnchor() {
    if (itemCount === 0 || !(viewportHeight > 0)) return -1;
    let best = -1;
    let bestTop = Infinity;
    for (let c = 0; c < cols; c++) {
      const list = columnItems[c];
      const pos = firstInColumn(list, scrollY + EDGE);
      if (pos < list.length) {
        const idx = list[pos];
        const t = itemTop[idx];
        if (t < scrollY + viewportHeight && (t < bestTop - 0.5 || (Math.abs(t - bestTop) <= 0.5 && idx < best))) {
          bestTop = t;
          best = idx;
        }
      }
    }
    return best;
  }

  function offsetOf(place) {
    if (place === AT_END) return maxScroll();
    return Math.max(0, Math.min(maxScroll(), rowTop(place)));
  }

  function isMeasured(row) {
    return !isDynamic || (row >= 0 && row < itemCount && measured[row] === 1);
  }

  function followGoal() {
    scrollY = offsetOf(goal);
    if (!(viewportHeight > 0)) return;
    const visible = itemsInBand(scrollY, scrollY + viewportHeight);
    for (let k = 0; k < visible.length; k++) {
      if (!isMeasured(visible[k])) return;
    }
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

  function setViewport(nextHeight, nextWidth) {
    const vh = Math.max(0, Number(nextHeight) || 0);
    viewportHeight = vh;
    if (nextWidth !== undefined) {
      const vw = Math.max(0, Number(nextWidth) || 0);
      if ((vw > 0) !== (viewportWidth > 0) || Math.abs(vw - viewportWidth) > 0.5) {
        viewportWidth = vw;
      }
    }
    const nextMax = maxScroll();
    if (scrollY > nextMax || scrollY < 0) {
      scrollY = Math.max(0, Math.min(nextMax, scrollY));
    }
    if (goal !== null) followGoal();
    return scrollY;
  }

  function goalIn(data, keyExtractor, stays) {
    if (goal === AT_END || stays === AT_START) return null;
    if (!lastDataRef || !keyExtractor) return null;
    const row = rowAfterEdits(listRowEdits(lastDataRef, data, keyExtractor, goal + 1), goal);
    return row < 0 ? null : row;
  }

  function placeToKeep(data, keyExtractor, columnsChanged) {
    if (!lastDataRef?.length || !(viewportHeight > 0)) return null;
    if (scrollY <= 0) return AT_START;
    const anchor = topVisibleAnchor();
    if (anchor < 0) return null;
    if (data === lastDataRef) {
      return columnsChanged ? [anchor, anchor, itemTop[anchor] - scrollY] : null;
    }
    if (!keyExtractor) return null;
    const visible = itemsInBand(scrollY, scrollY + viewportHeight);
    const maxVis = visible.length > 0 ? visible[visible.length - 1] : anchor;
    const edits = listRowEdits(lastDataRef, data, keyExtractor, Math.min(lastDataRef.length, maxVis + 1));
    const isEmpty = (r) => heights[r] === 0;
    const first = visible.length > 0 ? visible[0] : anchor;
    const last = Math.min(maxVis, lastDataRef.length - 1);
    const stayed = rowThatStays(edits, first, last, false, isEmpty);
    return stayed ? [stayed[0], stayed[1], itemTop[stayed[0]] - scrollY] : null;
  }

  function isPureAppend(prevData, nextData, prevKeyOf, nextKeyOf) {
    if (!prevData || nextData.length < prevData.length) return false;
    const sameExtractor = prevKeyOf === nextKeyOf;
    for (let i = 0; i < prevData.length; i++) {
      if (sameExtractor && prevData[i] === nextData[i]) continue;
      if (!prevKeyOf || prevKeyOf(prevData[i], i) !== nextKeyOf(nextData[i], i)) return false;
    }
    return true;
  }

  function syncConfig({
    data,
    keyExtractor,
    estimatedHeight: nextEst,
    dynamic: nextDynamic,
    numColumns: nextCols,
    columnGap: nextColGap,
    rowGap: nextRowGap,
    overscan: nextOverscan,
    isFullWidth: nextIsFullWidth,
  }) {
    const resolvedCols = clampColumns(nextCols ?? cols);
    const resolvedColGap = clampGap(nextColGap ?? colGap);
    const resolvedRowGap = clampGap(nextRowGap ?? rGap);
    const resolvedEst = Math.max(1, Number(nextEst) || 1);
    const resolvedDynamic = Boolean(nextDynamic);
    const resolvedOverscan = Math.max(0, Number(nextOverscan) || 0);
    const sig = `${data.length}|${resolvedEst}|${resolvedDynamic}|${resolvedCols}|${resolvedOverscan}`;
    // setGaps can update the live CSS gaps independently of the last config.
    const gapChanged = resolvedColGap !== colGap || resolvedRowGap !== rGap;
    const hasNextFw = typeof nextIsFullWidth === 'function';
    const hadFw = typeof lastIsFullWidth === 'function';
    if (data === lastDataRef && sig === lastConfigSig && !gapChanged) {
      if ((!hasNextFw && !hadFw) || (hasNextFw && nextIsFullWidth === lastIsFullWidth)) {
        return { scrollY, contentHeight: contentHeight(), maxScroll: maxScroll() };
      }
    }

    const oldCount = itemCount;
    const nextCount = data.length;
    const nextFullWidth = computeFullWidth(data, nextIsFullWidth, nextCount);
    const commonCount = Math.min(oldCount, nextCount);
    let prefixFwChanged = false;
    for (let i = 0; i < commonCount; i++) {
      if (nextFullWidth[i] !== fullWidth[i]) {
        prefixFwChanged = true;
        break;
      }
    }
    const fullWidthChanged = prefixFwChanged || (nextCount !== oldCount && (hasNextFw || hadFw));
    if (data === lastDataRef && sig === lastConfigSig && !gapChanged && !fullWidthChanged) {
      lastIsFullWidth = nextIsFullWidth;
      return { scrollY, contentHeight: contentHeight(), maxScroll: maxScroll() };
    }

    const columnsChanged = resolvedCols !== cols;
    const estChanged = Math.abs(resolvedEst - estH) > 0.01 || resolvedDynamic !== isDynamic;
    const stays = placeToKeep(data, keyExtractor, columnsChanged || gapChanged || fullWidthChanged);
    if (goal !== null && data !== lastDataRef) {
      goal = goalIn(data, keyExtractor, stays);
    }

    const pureAppend =
      !columnsChanged &&
      !gapChanged &&
      !estChanged &&
      !prefixFwChanged &&
      data !== lastDataRef &&
      keyExtractor != null &&
      isPureAppend(lastDataRef, data, keyOf, keyExtractor);

    invalidateCardWidths(resolvedColGap);
    cols = resolvedCols;
    colGap = resolvedColGap;
    rGap = resolvedRowGap;
    estH = resolvedEst;
    isDynamic = resolvedDynamic;
    overscanVp = resolvedOverscan;
    itemCount = nextCount;

    if (columnsChanged) {
      // Width changes affect wrapped captions and aspect-ratio cards; unlock columns and re-measure cleanly.
      keyedHeights.clear();
    }

    if (pureAppend && nextCount >= oldCount) {
      fullWidth = nextFullWidth;
      if (nextCount > oldCount) {
        const nextHeights = new Float64Array(nextCount);
        const nextMeasured = new Uint8Array(nextCount);
        const nextAssigned = new Int16Array(nextCount);
        const nextCol = new Int16Array(nextCount);
        const nextTop = new Float64Array(nextCount);
        nextHeights.set(heights);
        nextMeasured.set(measured);
        nextAssigned.set(assignedCol);
        nextCol.set(itemCol);
        nextTop.set(itemTop);
        nextHeights.fill(estH, oldCount);
        nextAssigned.fill(-1, oldCount);
        heights = nextHeights;
        measured = nextMeasured;
        assignedCol = nextAssigned;
        itemCol = nextCol;
        itemTop = nextTop;
        for (let i = oldCount; i < nextCount; i++) {
          if (isDynamic && keyExtractor) {
            const cached = keyedHeights.get(keyExtractor(data[i], i));
            if (cached !== undefined && cached.fullWidth === (fullWidth[i] === 1)) {
              heights[i] = cached.height;
              measured[i] = 1;
            }
          }
          placeItem(i);
          if (measured[i] === 1 && fullWidth[i] === 0) assignedCol[i] = itemCol[i];
        }
      }
    } else {
      const prevHeights = heights;
      const prevMeasured = measured;
      const prevAssigned = assignedCol;
      const prevFullWidth = fullWidth;
      fullWidth = nextFullWidth;
      heights = new Float64Array(nextCount);
      measured = new Uint8Array(nextCount);
      assignedCol = new Int16Array(nextCount);
      itemCol = new Int16Array(nextCount);
      itemTop = new Float64Array(nextCount);
      heights.fill(estH);
      assignedCol.fill(-1);

      if (isDynamic && !columnsChanged && !estChanged) {
        if (data === lastDataRef) {
          const keep = Math.min(oldCount, nextCount);
          let sawFlip = false;
          for (let i = 0; i < keep; i++) {
            if (prevFullWidth[i] === fullWidth[i]) {
              heights[i] = prevHeights[i];
              measured[i] = prevMeasured[i];
              assignedCol[i] = fullWidth[i] === 1 || sawFlip ? -1 : prevAssigned[i];
            } else {
              sawFlip = true;
              if (keyExtractor) keyedHeights.delete(keyExtractor(data[i], i));
            }
          }
        } else if (keyExtractor && keyedHeights.size > 0) {
          for (let i = 0; i < nextCount; i++) {
            const k = keyExtractor(data[i], i);
            const cached = keyedHeights.get(k);
            if (cached !== undefined) {
              if (cached.fullWidth === (fullWidth[i] === 1)) {
                heights[i] = cached.height;
                measured[i] = 1;
              } else {
                keyedHeights.delete(k);
              }
            }
          }
        }
      }
      recomputeAll();
      for (let i = 0; i < nextCount; i++) {
        if (measured[i] === 1 && fullWidth[i] === 0 && assignedCol[i] < 0) assignedCol[i] = itemCol[i];
      }
    }

    const newMax = maxScroll();
    if (nextCount === 0) {
      scrollY = 0;
    } else if (stays === AT_START) {
      scrollY = 0;
    } else if (Array.isArray(stays)) {
      scrollY = Math.max(0, Math.min(newMax, itemTop[stays[1]] - stays[2]));
    } else {
      scrollY = Math.max(0, Math.min(newMax, scrollY));
    }

    lastCount = nextCount;
    lastDataRef = data;
    lastIsFullWidth = nextIsFullWidth;
    keyOf = keyExtractor;
    lastConfigSig = sig;
    return { scrollY, contentHeight: contentHeight(), maxScroll: newMax };
  }

  function hasRow(row, key) {
    return row >= 0 && row < itemCount && (!keyOf || keyOf(lastDataRef[row], row) === key);
  }

  function measureRow(row, key, measuredHeight) {
    if (!isDynamic || row < 0 || row >= itemCount || !(measuredHeight >= 0 && measuredHeight < Infinity)) {
      return { changed: false, scrollY, delta: 0 };
    }
    const nextH = Math.max(0, measuredHeight);
    const curH = heights[row];
    const wasMeasured = measured[row] === 1;
    const diff = nextH - curH;
    const sizeChanged = Math.abs(diff) > 0.5 || (nextH === 0) !== (curH === 0);

    const isFw = fullWidth[row] === 1;
    if (key !== undefined) {
      const prev = keyedHeights.get(key);
      if (sizeChanged || !prev || prev.fullWidth !== isFw) {
        keyedHeights.set(key, { height: sizeChanged ? nextH : curH, fullWidth: isFw });
      }
    }

    if (!sizeChanged && wasMeasured) {
      if (goal !== null) followGoal();
      return { changed: false, scrollY, delta: 0 };
    }

    const anchor = scrollY > 0 ? topVisibleAnchor() : -1;
    const anchorOldTop = anchor >= 0 ? itemTop[anchor] : 0;

    if (sizeChanged) heights[row] = nextH;
    measured[row] = 1;

    if (!wasMeasured) {
      // First measurement: allow this item and unmeasured items after it to rebalance into the shortest column,
      // then lock this item's resolved column so later height edits stay in-column.
      assignedCol[row] = -1;
      recomputeAll();
      if (!isFw) assignedCol[row] = itemCol[row];
    } else {
      // Subsequent height edit: every measured item stays in its locked column; cards below in the same column shift.
      if (!isFw && assignedCol[row] < 0) assignedCol[row] = itemCol[row];
      recomputeAll();
    }

    if (goal !== null) {
      followGoal();
      return { changed: sizeChanged, scrollY, delta: sizeChanged ? diff : 0 };
    }

    if (sizeChanged) {
      const newMax = maxScroll();
      if (anchor >= 0 && anchor !== row) {
        const shift = itemTop[anchor] - anchorOldTop;
        scrollY = Math.max(0, Math.min(newMax, scrollY + shift));
      } else {
        scrollY = Math.max(0, Math.min(newMax, scrollY));
      }
    }

    return { changed: sizeChanged, scrollY, delta: sizeChanged ? diff : 0 };
  }

  function invalidateCardWidths(nextGap) {
    if (!isDynamic || cols === 1 || nextGap === colGap) return;
    for (const [key, entry] of keyedHeights) {
      if (!entry.fullWidth) keyedHeights.delete(key);
    }
    for (let i = 0; i < itemCount; i++) {
      if (fullWidth[i]) continue;
      heights[i] = estH;
      measured[i] = 0;
      assignedCol[i] = -1;
    }
  }

  function setGaps(nextColGap, nextRowGap) {
    const cg = Number.isFinite(nextColGap) && nextColGap > 0 ? nextColGap : 0;
    const rg = Number.isFinite(nextRowGap) && nextRowGap > 0 ? nextRowGap : 0;
    if (cg === colGap && rg === rGap) return false;
    const anchor = scrollY > 0 ? topVisibleAnchor() : -1;
    const oldTop = anchor >= 0 ? itemTop[anchor] : 0;
    invalidateCardWidths(cg);
    colGap = cg;
    rGap = rg;
    if (itemCount > 0) recomputeAll();
    if (anchor >= 0) scrollY += itemTop[anchor] - oldTop;
    scrollY = Math.max(0, Math.min(maxScroll(), scrollY));
    return true;
  }

  function onUserScroll(nextScrollY) {
    const ms = maxScroll();
    const from = scrollY;
    scrollY = Math.max(0, Math.min(ms, Number(nextScrollY) || 0));
    if (Math.abs(scrollY - from) > 1) {
      goal = null;
    }
    return scrollEvent();
  }

  function scrollToOffset(offset) {
    const ms = maxScroll();
    scrollY = Math.max(0, Math.min(ms, Number(offset) || 0));
    goal = null;
    return scrollY;
  }

  function scrollToEnd() {
    scrollY = maxScroll();
    goal = AT_END;
    followGoal();
    return scrollY;
  }

  function scrollToIndex(index) {
    if (itemCount === 0) return 0;
    const clampedIdx = Math.max(0, Math.min(itemCount - 1, index | 0));
    scrollY = offsetOf(clampedIdx);
    goal = clampedIdx;
    followGoal();
    return scrollY;
  }

  function visibleItems() {
    if (itemCount === 0) return [];
    const vh = viewportHeight || 800;
    const pad = vh * overscanVp;
    return itemsInBand(Math.max(0, scrollY - pad), scrollY + vh + pad);
  }

  function viewportIndices(offset = scrollY) {
    if (!(viewportHeight > 0 && viewportWidth > 0)) return null;
    return itemsInBand(offset, offset + viewportHeight).filter((row) => heights[row] > 0);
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
    get viewportWidth() {
      return viewportWidth;
    },
    get numColumns() {
      return cols;
    },
    get columnGap() {
      return colGap;
    },
    get rowGap() {
      return rGap;
    },
    get isPinnedToBottom() {
      return false;
    },
    get lastCount() {
      return lastCount;
    },
    columnWidth,
    columnLeft,
    isFullWidthRow,
    itemColumn,
    itemLeft,
    itemWidth,
    totalHeight,
    contentHeight,
    maxScroll,
    isAtEnd,
    rowTop,
    rowHeight,
    scrollEvent,
    setViewport,
    setGaps,
    syncConfig,
    hasRow,
    measureRow,
    onUserScroll,
    scrollToOffset,
    scrollToEnd,
    scrollToIndex,
    visibleItems,
    reportVisibility: createListVisibility(viewportIndices),
    viewportIndices,
    moveSmoothScroll,
    onReaderInput,
    slotRows(initialCount) {
      if (viewportHeight > 0) return visibleItems();
      const end = Math.min(itemCount, initialCount);
      const out = [];
      for (let i = 0; i < end; i++) out.push(i);
      return out;
    },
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
