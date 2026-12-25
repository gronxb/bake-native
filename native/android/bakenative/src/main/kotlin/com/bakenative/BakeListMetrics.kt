package com.bakenative

import kotlin.math.abs
import kotlin.math.max

/** Flags matching `bake_core::style_keys::BAKE_LIST_FLAG_*`. */
internal const val LIST_FLAG_DYNAMIC_HEIGHT: Int = 1 shl 0
internal const val LIST_FLAG_STICKY_BOTTOM: Int = 1 shl 1
internal const val LIST_FLAG_ALIGN_END: Int = 1 shl 2
internal const val LIST_FLAG_INVERTED: Int = 1 shl 3

internal const val STICKY_BOTTOM_THRESHOLD_DP: Float = 24f
internal const val HEIGHT_EPSILON_DP: Float = 0.5f

internal data class RowMeasureUpdate(
    val changed: Boolean,
    val oldExtentDp: Float,
    val newExtentDp: Float,
    val deltaDp: Float,
    val oldRowTopDp: Float,
    val newScrollOffsetDp: Float,
    val scrollDeltaDp: Float,
)

internal data class ScrollPositionTarget(
    val adapterPosition: Int,
    val offsetFromPaddingDp: Float,
)

/**
 * Pure top-down timeline & layout math for [BakeRecyclerList], unified with Web / GPUI / iOS:
 * - O(log N) prefix sums and dynamic row height updates via a Fenwick tree of deltas.
 * - `alignToEnd` & `inverted` short-list bottom padding and `adapterPos <-> dataRow` mapping.
 * - `stickyToBottom` auto-follow pin state (24dp bottom threshold).
 * - Scroll-anchor preservation when an above-viewport row changes height dynamically.
 */
internal class BakeListMetrics {
    var itemCount: Int = 0
        private set

    var defaultItemExtentDp: Float = 64f
        private set

    var viewportExtentDp: Float = 0f
        private set

    var flags: Int = 0
        private set

    var isPinnedToBottom: Boolean = false
        private set

    var initializedSticky: Boolean = false
        private set

    var currentScrollOffsetDp: Float = 0f

    /** Border and padding before the first row and after the last one, along the scroll axis. */
    var startInsetDp: Float = 0f
        private set
    var endInsetDp: Float = 0f
        private set

    fun setInsets(startDp: Float, endDp: Float) {
        startInsetDp = startDp
        endInsetDp = endDp
    }

    // 1-indexed Fenwick tree storing delta[i] = measuredHeight[i] - defaultItemExtentDp
    // for i in 0 until bitCap (where bitCap is 0 or a power of 2).
    private var bit: DoubleArray = DoubleArray(0)
    private var bitCap: Int = 0
    private val measured = HashMap<Int, Float>()

    val dynamicHeight: Boolean
        get() = (flags and LIST_FLAG_DYNAMIC_HEIGHT) != 0

    val stickyToBottom: Boolean
        get() = (flags and LIST_FLAG_STICKY_BOTTOM) != 0

    val alignToEnd: Boolean
        get() = (flags and LIST_FLAG_ALIGN_END) != 0

    val inverted: Boolean
        get() = (flags and LIST_FLAG_INVERTED) != 0

    fun setFlags(nextFlags: Int) {
        val wasSticky = stickyToBottom
        val wasInverted = inverted
        val wasDynamic = dynamicHeight
        flags = nextFlags
        if (!wasSticky && stickyToBottom) {
            isPinnedToBottom = true
            initializedSticky = false
        } else if (wasSticky && !stickyToBottom) {
            isPinnedToBottom = false
        }
        if (!wasInverted && inverted) {
            initializedSticky = false
        }
        if (wasDynamic && !dynamicHeight) {
            clearMeasuredHeights()
        }
    }

    /**
     * Initializes `stickyToBottom` or `inverted` lists to `maxScrollDp()` once a non-empty
     * viewport and at least one item exist, matching Web / GPUI / iOS. Returns the initialized
     * offset when an initial bottom-pin occurred, or `null` otherwise.
     */
    fun consumeInitialBottomScroll(): Float? {
        if ((stickyToBottom || inverted) && !initializedSticky && viewportExtentDp > 0f && itemCount > 0) {
            val target = maxScrollDp()
            currentScrollOffsetDp = target
            if (stickyToBottom) {
                isPinnedToBottom = true
            }
            initializedSticky = true
            return target
        }
        return null
    }

    fun setConfig(nextItemCount: Int, nextDefaultExtentDp: Float) {
        val safeCount = max(0, nextItemCount)
        val safeExtent = if (nextDefaultExtentDp.isFinite() && nextDefaultExtentDp > 0f) {
            nextDefaultExtentDp
        } else {
            64f
        }
        val oldExtent = defaultItemExtentDp
        val oldCount = itemCount
        val oldContent = contentExtentDp()
        itemCount = safeCount
        defaultItemExtentDp = safeExtent

        if (safeCount == 0) {
            clearMeasuredHeights()
            currentScrollOffsetDp = 0f
            initializedSticky = false
            if (stickyToBottom) {
                isPinnedToBottom = true
            }
            return
        }

        if (safeCount < oldCount && measured.isNotEmpty()) {
            val iter = measured.entries.iterator()
            while (iter.hasNext()) {
                val entry = iter.next()
                if (entry.key >= safeCount) {
                    bitAdd(entry.key, -(entry.value.toDouble() - oldExtent.toDouble()))
                    iter.remove()
                }
            }
        }

        if (oldExtent != safeExtent && measured.isNotEmpty()) {
            val shift = oldExtent.toDouble() - safeExtent.toDouble()
            for (idx in measured.keys) {
                bitAdd(idx, shift)
            }
        }

        val newContent = contentExtentDp()
        val maxS = maxScrollDp()
        if (consumeInitialBottomScroll() != null) {
            return
        }
        if (stickyToBottom && isPinnedToBottom && safeCount > oldCount) {
            currentScrollOffsetDp = maxS
        } else if (inverted && !isPinnedToBottom && safeCount > oldCount && viewportExtentDp > 0f) {
            // Older history appended at the top of an inverted list: shift scroll offset by the
            // added content height so currently visible items stay locked at the same viewport Y.
            val added = max(0f, newContent - oldContent)
            currentScrollOffsetDp = (currentScrollOffsetDp + added).coerceIn(0f, maxS)
        } else if (currentScrollOffsetDp > maxS) {
            currentScrollOffsetDp = maxS
        }
    }

    /**
     * Updates the viewport extent (dp). Returns `true` when this viewport update triggered the
     * one-time initial bottom scroll for `stickyToBottom` or `inverted` lists.
     */
    fun setViewportExtent(nextViewportDp: Float): Boolean {
        viewportExtentDp = if (nextViewportDp.isFinite() && nextViewportDp > 0f) nextViewportDp else 0f
        if (consumeInitialBottomScroll() != null) {
            return true
        }
        val maxS = maxScrollDp()
        if (currentScrollOffsetDp > maxS) {
            currentScrollOffsetDp = maxS
        }
        return false
    }

    fun clearMeasuredHeights() {
        measured.clear()
        if (bitCap > 0) {
            bit.fill(0.0)
        }
    }

    fun rowExtentDp(dataRow: Int): Float {
        if (dataRow !in 0 until itemCount) return defaultItemExtentDp
        if (!dynamicHeight) return defaultItemExtentDp
        return measured[dataRow] ?: defaultItemExtentDp
    }

    /** Sum of heights of data rows `0..<count` (dp) in O(log N). */
    fun prefixSumDp(count: Int): Float {
        val k = count.coerceIn(0, itemCount)
        if (k == 0) return 0f
        val base = k.toDouble() * defaultItemExtentDp.toDouble()
        if (!dynamicHeight || measured.isEmpty() || bitCap == 0) {
            return base.toFloat()
        }
        val deltaSum = bitQuery(minOf(k, bitCap))
        return max(0.0, base + deltaSum).toFloat()
    }

    /** The rows with the insets around them. */
    fun totalExtentDp(): Float = startInsetDp + prefixSumDp(itemCount) + endInsetDp

    fun contentExtentDp(): Float {
        val total = totalExtentDp()
        return if (alignToEnd || inverted) max(total, viewportExtentDp) else total
    }

    fun maxScrollDp(): Float = max(0f, contentExtentDp() - viewportExtentDp)

    /** What is before the first adapter row: the inset, and the free space of a short list at the end. */
    fun topPadDp(): Float {
        val free = if (alignToEnd || inverted) viewportExtentDp - totalExtentDp() else 0f
        return startInsetDp + max(0f, free)
    }

    fun adapterPosToDataRow(adapterPos: Int): Int {
        if (adapterPos !in 0 until itemCount) return -1
        return if (inverted) itemCount - 1 - adapterPos else adapterPos
    }

    /** Top (or left when horizontal) content coordinate (dp) of [dataRow] in unified top-down space. */
    fun rowTopDp(dataRow: Int): Float {
        if (itemCount <= 0) return 0f
        val clamped = dataRow.coerceIn(0, itemCount - 1)
        return if (inverted) {
            contentExtentDp() - endInsetDp - prefixSumDp(clamped + 1)
        } else {
            topPadDp() + prefixSumDp(clamped)
        }
    }

    fun adapterPosTopDp(adapterPos: Int): Float {
        val row = adapterPosToDataRow(adapterPos)
        if (row < 0) return 0f
        return rowTopDp(row)
    }

    fun isNearBottom(scrollOffsetDp: Float): Boolean {
        val maxS = maxScrollDp()
        return maxS <= 0.5f || (maxS - scrollOffsetDp) <= STICKY_BOTTOM_THRESHOLD_DP
    }

    fun onUserScroll(scrollOffsetDp: Float) {
        val clamped = scrollOffsetDp.coerceIn(0f, maxScrollDp())
        currentScrollOffsetDp = clamped
        if (stickyToBottom) {
            isPinnedToBottom = isNearBottom(clamped)
            initializedSticky = true
        } else if (inverted) {
            initializedSticky = true
        }
    }

    fun onProgrammaticScroll(scrollOffsetDp: Float): Float {
        val clamped = scrollOffsetDp.coerceIn(0f, maxScrollDp())
        currentScrollOffsetDp = clamped
        if (stickyToBottom) {
            isPinnedToBottom = isNearBottom(clamped)
            initializedSticky = true
        } else if (inverted) {
            initializedSticky = true
        }
        return clamped
    }

    /**
     * Exact top-down scroll offset (dp) for `ListHandle.scrollToIndex(index)` using measured
     * dynamic heights and unified `inverted` alignment (matching Web, GPUI, and iOS).
     */
    fun scrollOffsetForIndexDp(index: Int): Float {
        if (itemCount <= 0) return 0f
        val idx = index.coerceIn(0, itemCount - 1)
        val top = rowTopDp(idx)
        val raw = if (inverted) {
            top + rowExtentDp(idx) - viewportExtentDp
        } else {
            top
        }
        return raw.coerceIn(0f, maxScrollDp())
    }

    /**
     * Shifts all measured dynamic height deltas right by [delta] when items are prepended at
     * index 0 (`0 until delta` take `defaultItemExtentDp`), rebuilds the Fenwick tree, grows
     * `itemCount` by [delta], and preserves the scroll anchor:
     * - `stickyToBottom && isPinnedToBottom`: stays pinned at `maxScrollDp()`.
     * - `!inverted && !isPinnedToBottom`: shifts scroll down by added content height
     *   (`delta * defaultItemExtentDp`, accounting for any short-list `alignToEnd` top padding).
     * - `inverted && !isPinnedToBottom`: stays unchanged (top-down coordinates of older rows
     *   remain invariant when newest items are prepended at index 0).
     */
    fun prepend(delta: Int): Float {
        if (delta <= 0) return currentScrollOffsetDp
        val oldContent = contentExtentDp()
        itemCount += delta
        if (measured.isNotEmpty()) {
            val shifted = HashMap<Int, Float>(measured.size)
            for ((idx, h) in measured) {
                shifted[idx + delta] = h
            }
            measured.clear()
            measured.putAll(shifted)
            rebuildBit()
        }
        val newContent = contentExtentDp()
        val newMax = maxScrollDp()
        val target = when {
            stickyToBottom && isPinnedToBottom -> newMax
            !inverted && !isPinnedToBottom -> {
                val added = if (viewportExtentDp > 0f) {
                    max(0f, newContent - oldContent)
                } else {
                    delta.toFloat() * defaultItemExtentDp
                }
                (currentScrollOffsetDp + added).coerceIn(0f, newMax)
            }
            else -> currentScrollOffsetDp.coerceIn(0f, newMax)
        }
        currentScrollOffsetDp = target
        return target
    }

    /**
     * Exact top-down scroll offset (dp) given the first laid-out child's adapter position and
     * its viewport-relative start coordinate (`child.top / density` or `child.left / density`).
     */
    fun scrollOffsetFromFirstVisible(adapterPos: Int, childStartDp: Float): Float {
        val dataRow = adapterPosToDataRow(adapterPos)
        if (dataRow < 0) return 0f
        val raw = rowTopDp(dataRow) - childStartDp
        return raw.coerceIn(0f, maxScrollDp())
    }

    /**
     * Maps a target scroll offset (dp) to `(adapterPosition, offsetFromPaddingDp)` for
     * `LinearLayoutManager.scrollToPositionWithOffset`.
     */
    fun positionForScrollOffset(targetScrollDp: Float): ScrollPositionTarget? {
        if (itemCount <= 0) return null
        val scroll = targetScrollDp.coerceIn(0f, maxScrollDp())
        val pad = topPadDp()
        if (scroll <= pad) {
            return ScrollPositionTarget(adapterPosition = 0, offsetFromPaddingDp = -scroll)
        }
        // Binary search the largest adapterPos with adapterPosTopDp(pos) <= scroll.
        var lo = 0
        var hi = itemCount - 1
        var best = 0
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            val top = adapterPosTopDp(mid)
            if (top <= scroll + 0.001f) {
                best = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        val offsetFromPad = adapterPosTopDp(best) - scroll - pad
        return ScrollPositionTarget(adapterPosition = best, offsetFromPaddingDp = offsetFromPad)
    }

    /** True when a row that measures [extentDp] keeps its extent, so that recording it would change nothing. */
    fun hasExtent(dataRow: Int, extentDp: Float): Boolean = abs(extentDp - rowExtentDp(dataRow)) <= HEIGHT_EPSILON_DP

    /**
     * Records a dynamically measured extent for [dataRow] and computes the anchored scroll target.
     */
    fun recordMeasuredExtent(
        dataRow: Int,
        measuredExtentDp: Float,
        currentScrollDp: Float = currentScrollOffsetDp,
    ): RowMeasureUpdate {
        if (!dynamicHeight || dataRow !in 0 until itemCount || !measuredExtentDp.isFinite() || measuredExtentDp <= 0f) {
            val existing = rowExtentDp(dataRow)
            return RowMeasureUpdate(
                changed = false,
                oldExtentDp = existing,
                newExtentDp = existing,
                deltaDp = 0f,
                oldRowTopDp = if (dataRow in 0 until itemCount) rowTopDp(dataRow) else 0f,
                newScrollOffsetDp = currentScrollDp,
                scrollDeltaDp = 0f,
            )
        }
        val hOld = rowExtentDp(dataRow)
        if (hasExtent(dataRow, measuredExtentDp)) {
            return RowMeasureUpdate(
                changed = false,
                oldExtentDp = hOld,
                newExtentDp = hOld,
                deltaDp = 0f,
                oldRowTopDp = rowTopDp(dataRow),
                newScrollOffsetDp = currentScrollDp,
                scrollDeltaDp = 0f,
            )
        }
        val oldRowTop = rowTopDp(dataRow)
        setMeasuredExtentInternal(dataRow, measuredExtentDp, hOld)
        val newMaxScroll = maxScrollDp()
        val delta = measuredExtentDp - hOld
        val targetOffset = when {
            stickyToBottom && isPinnedToBottom -> newMaxScroll
            oldRowTop < currentScrollDp -> (currentScrollDp + delta).coerceIn(0f, newMaxScroll)
            else -> currentScrollDp.coerceIn(0f, newMaxScroll)
        }
        currentScrollOffsetDp = targetOffset
        return RowMeasureUpdate(
            changed = true,
            oldExtentDp = hOld,
            newExtentDp = measuredExtentDp,
            deltaDp = delta,
            oldRowTopDp = oldRowTop,
            newScrollOffsetDp = targetOffset,
            scrollDeltaDp = targetOffset - currentScrollDp,
        )
    }

    private fun setMeasuredExtentInternal(dataRow: Int, newExtentDp: Float, oldExtentDp: Float) {
        ensureBitCapacity(dataRow + 1)
        measured[dataRow] = newExtentDp
        bitAdd(dataRow, newExtentDp.toDouble() - oldExtentDp.toDouble())
    }

    private fun rebuildBit() {
        if (measured.isEmpty()) {
            if (bitCap > 0) bit.fill(0.0)
            return
        }
        var maxIdx = 0
        for (idx in measured.keys) {
            if (idx > maxIdx) maxIdx = idx
        }
        ensureBitCapacity(maxIdx + 1)
        bit.fill(0.0)
        val def = defaultItemExtentDp.toDouble()
        for ((idx, h) in measured) {
            val delta = h.toDouble() - def
            if (delta != 0.0) {
                var i = idx + 1
                while (i <= bitCap) {
                    bit[i] += delta
                    i += i and -i
                }
            }
        }
    }

    private fun ensureBitCapacity(minSize: Int) {
        if (minSize <= bitCap) return
        val oldCap = bitCap
        var newCap = if (oldCap == 0) 16 else oldCap
        while (newCap < minSize) {
            newCap = newCap shl 1
        }
        val next = bit.copyOf(newCap + 1)
        if (oldCap > 0) {
            var p = oldCap
            while (p < newCap) {
                next[p shl 1] = next[p]
                p = p shl 1
            }
        }
        bit = next
        bitCap = newCap
    }

    private fun bitAdd(zeroBasedIdx: Int, delta: Double) {
        if (delta == 0.0) return
        ensureBitCapacity(zeroBasedIdx + 1)
        var i = zeroBasedIdx + 1
        while (i <= bitCap) {
            bit[i] += delta
            i += i and -i
        }
    }

    private fun bitQuery(count: Int): Double {
        var sum = 0.0
        var i = count.coerceIn(0, bitCap)
        while (i > 0) {
            sum += bit[i]
            i -= i and -i
        }
        return sum
    }
}
