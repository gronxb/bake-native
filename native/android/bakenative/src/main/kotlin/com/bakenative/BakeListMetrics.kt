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

/** Offsets that may be missing are `NaN` and not null: a `Float?` is an object. */
internal fun Float.orIfNaN(other: Float): Float = if (isNaN()) other else this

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
 *
 * [pixelDp] is the size of one pixel of the screen. A list stands at a whole pixel, so up to that much of a row
 * can be left at an edge that the app or the reader scrolled it out of.
 */
internal class BakeListMetrics(val pixelDp: Float = 1f) {
    /** A row with no more than this in view is not in view. */
    val edgeDp by lazy(LazyThreadSafetyMode.NONE) { BakeListGoalRule.core.viewEdge(pixelDp) }

    var itemCount: Int = 0
        private set

    var defaultItemExtentDp: Float = 64f
        private set

    var viewportExtentDp: Float = 0f
        private set

    /** The padding of the list before its first row and after its last one. It scrolls with them. */
    private var startPadDp = 0f
    private var endPadDp = 0f

    /** The parts of a commit come in: box, padding, heights, flags and rows. Only after the last one the end of the content is known. */
    var inCommit = false
        private set

    /** Rows of this commit put the list at its end. */
    private var goesToEnd = false

    /** This commit brought another box or other edges. */
    private var portIsNew = false
    private var endBefore = 0f

    var flags: Int = 0
        private set

    var isPinnedToBottom: Boolean = false
        private set

    var initializedSticky: Boolean = false
        private set

    /**
     * The app scrolled to an offset or a row: the upper edge holds, also in a `stickyToBottom` list. That ends
     * when the reader scrolls, and when rows came or went between the row there and the one that keeps its place.
     */
    private var holdsTop = false

    var currentScrollOffsetDp: Float = 0f

    // 1-indexed Fenwick tree storing delta[i] = measuredHeight[i] - defaultItemExtentDp
    // for i in 0 until bitCap (where bitCap is 0 or a power of 2).
    private var bit: DoubleArray = DoubleArray(0)
    private var bitCap: Int = 0

    /** The height of each row that was measured, 0 for the others, [EMPTY] or [MARKED] for 0. Empty before the first one. */
    private var measured = FloatArray(0)

    /** How many rows are 0 high. */
    var emptyRows = 0
        private set

    /** How many of them are to be measured again. */
    var markedRows = 0
        private set

    /** The rows that are 0 high are others than before, or are to be measured again: [BakeListEmptyRows.sync] looks. */
    var emptyRowsChanged = false

    /** A row in view whose height the last choice of the empty rows did not know, or -1. It is made again with that. */
    var awaitedRow = -1

    /** The rows that are items of the RecyclerView, in order. Null: every row is one. */
    var shownRows: IntArray? = null

    val adapterCount: Int get() = shownRows?.size ?: itemCount

    val dynamicHeight: Boolean
        get() = (flags and LIST_FLAG_DYNAMIC_HEIGHT) != 0

    val stickyToBottom: Boolean
        get() = (flags and LIST_FLAG_STICKY_BOTTOM) != 0

    val alignToEnd: Boolean
        get() = (flags and LIST_FLAG_ALIGN_END) != 0

    val inverted: Boolean
        get() = (flags and LIST_FLAG_INVERTED) != 0

    /**
     * The parts of one commit follow, and the list is at [offsetDp]. Until [closeCommit] an offset can lie past the end, and
     * nothing goes to the end: any limit between two parts would be one of a content that never is.
     */
    fun openCommit(offsetDp: Float) {
        inCommit = true
        goesToEnd = false
        portIsNew = false
        endBefore = maxScrollDp()
        currentScrollOffsetDp = offsetDp
    }

    /** The box or the edges of the list are others, also beside the axis that it scrolls in. */
    fun portChanged() {
        portIsNew = true
    }

    /**
     * All parts are in: the list goes once, to where they leave it. [wish] is where the app scrolls to in this commit: a row
     * or one of `LIST_GOAL_*`, and `LIST_GOAL_OFFSET` is [wishedDp]. Without one a list that follows its end goes there, when
     * the box, the edges or that end changed. Returns whether it goes to its end for that.
     */
    fun closeCommit(wish: Int = LIST_GOAL_NONE, wishedDp: Float = 0f): Boolean {
        inCommit = false
        if (wish == LIST_GOAL_OFFSET || (wish != LIST_GOAL_NONE && itemCount > 0)) {
            onProgrammaticScroll(if (wish == LIST_GOAL_OFFSET) wishedDp else offsetOf(wish))
            return false
        }
        if (consumeInitialBottomScroll() != null) return true
        val end = maxScrollDp()
        val follows = itemCount > 0 && (goesToEnd || (stickyToBottom && isPinnedToBottom && (portIsNew || end != endBefore)))
        currentScrollOffsetDp = if (follows) end else limited(currentScrollOffsetDp)
        return follows
    }

    private fun limited(offsetDp: Float): Float =
        if (inCommit) max(0f, offsetDp) else offsetDp.coerceIn(0f, maxScrollDp())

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
        if (!inCommit && (stickyToBottom || inverted) && !initializedSticky && viewportExtentDp > 0f && itemCount > 0) {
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
            shownRows = null
            currentScrollOffsetDp = 0f
            initializedSticky = false
            if (stickyToBottom) {
                isPinnedToBottom = true
            }
            return
        }

        for (row in safeCount until minOf(oldCount, measured.size)) {
            if (hasOwnExtent(row)) bitAdd(row, oldExtent.toDouble() - max(0f, measured[row]))
            if (measured[row] < 0f) emptyRows--
            if (measured[row] == MARKED) markedRows--
            measured[row] = 0f
        }
        if (safeCount != oldCount) shownRows?.let { shown ->
            val kept = shown.count { it < safeCount }
            val fresh = max(0, safeCount - oldCount)
            shownRows = shown.copyOf(kept + fresh).also { for (i in 0 until fresh) it[kept + i] = oldCount + i }
            emptyRowsChanged = true
        }
        if (oldExtent != safeExtent) rebuildBit()

        val newContent = contentExtentDp()
        if (consumeInitialBottomScroll() != null) {
            return
        }
        if (!inCommit && stickyToBottom && isPinnedToBottom && safeCount > oldCount) {
            currentScrollOffsetDp = maxScrollDp()
        } else if (inverted && !isPinnedToBottom && safeCount != oldCount && viewportExtentDp > 0f) {
            // Older rows came or went above the screen: an inverted list counts from its end.
            val added = newContent - oldContent
            currentScrollOffsetDp = limited(currentScrollOffsetDp + added)
        } else {
            currentScrollOffsetDp = limited(currentScrollOffsetDp)
        }
    }

    /**
     * The offset stays when the box or the padding changes, so the rows move (CSSOM View), and the end of the content
     * limits it. A list that follows its end goes with it when the padding changes. Returns what [setViewportExtent] does.
     */
    fun setScrollport(viewportDp: Float, startPadDp: Float, endPadDp: Float): Boolean {
        val padded = this.startPadDp != startPadDp || this.endPadDp != endPadDp
        this.startPadDp = startPadDp
        this.endPadDp = endPadDp
        if (setViewportExtent(viewportDp)) return true
        if (padded && !inCommit && stickyToBottom && isPinnedToBottom && viewportExtentDp > 0f && itemCount > 0) {
            currentScrollOffsetDp = maxScrollDp()
        }
        return false
    }

    /**
     * Updates the viewport extent (dp). Returns `true` when this viewport update triggered the
     * one-time initial bottom scroll for `stickyToBottom` or `inverted` lists.
     */
    fun setViewportExtent(nextViewportDp: Float): Boolean {
        val next = if (nextViewportDp.isFinite() && nextViewportDp > 0f) nextViewportDp else 0f
        if (next != viewportExtentDp) portChanged()
        viewportExtentDp = next
        if (consumeInitialBottomScroll() != null) {
            return true
        }
        currentScrollOffsetDp = limited(currentScrollOffsetDp)
        return false
    }

    fun clearMeasuredHeights() {
        measured.fill(0f)
        bit.fill(0.0)
        emptyRowsChanged = emptyRowsChanged || emptyRows > 0
        emptyRows = 0
        markedRows = 0
    }

    fun isEmpty(dataRow: Int): Boolean = emptyRows > 0 && dataRow in 0 until itemCount && rowExtentDp(dataRow) <= 0f

    /** Whether [dataRow] has shown its own height already, which can be equal to the estimate. */
    fun isMeasured(dataRow: Int): Boolean = hasOwnExtent(dataRow) && measured[dataRow] != MARKED

    private fun hasOwnExtent(dataRow: Int) = dataRow < measured.size && measured[dataRow] != 0f

    /** These rows may have another height now. One that is 0 high may have no slot to say so: it is measured again. */
    fun measureAgain(from: Int, until: Int) {
        if (emptyRows == 0) return
        for (row in max(0, from) until minOf(until, itemCount, measured.size)) {
            if (measured[row] != EMPTY) continue
            measured[row] = MARKED
            markedRows++
            emptyRowsChanged = true
        }
    }

    /** The empty row [row] grew: the empty rows next to it may have grown with it. */
    private fun measureRunAgain(row: Int) {
        var from = row
        while (from > 0 && measured[from - 1] < 0f) from--
        var until = row + 1
        while (until < measured.size && measured[until] < 0f) until++
        measureAgain(from, until)
    }

    /** Whether the lower edges of the rows in view stay when a row gets another height, and not the upper ones. */
    val holdsLowerEdge: Boolean
        get() = inverted || (stickyToBottom && !holdsTop)

    /** The row at [offsetDp]: the lowest one that begins there or above. */
    fun rowAtDp(offsetDp: Float): Int {
        var lo = 0
        var hi = itemCount - 1
        while (lo < hi) {
            val mid = (lo + hi + 1) ushr 1
            if (rowTopDp(if (inverted) itemCount - 1 - mid else mid) <= offsetDp + 0.001f) lo = mid else hi = mid - 1
        }
        return if (inverted) itemCount - 1 - lo else lo
    }

    /** How many of the rows `from until until` are items. */
    fun itemsBetween(from: Int, until: Int): Int {
        val shown = shownRows ?: return until - from
        return firstItemFrom(shown, until) - firstItemFrom(shown, from)
    }

    private fun firstItemFrom(shown: IntArray, row: Int): Int {
        val at = shown.binarySearch(row)
        return if (at < 0) at.inv() else at
    }

    /** Whether each row in view at [offsetDp] was measured. */
    fun hasHeightsAt(offsetDp: Float): Boolean {
        if (!dynamicHeight || itemCount == 0) return true
        val first = adapterPosToDataRow(positionForScrollOffset(offsetDp)?.adapterPosition ?: return true)
        val step = if (inverted) -1 else 1
        // By rows and not by items: an empty row can be no item. Those at the edges count too.
        var row = first - step
        while (row in 0 until itemCount && rowExtentDp(row) <= 0f) {
            if (!isMeasured(row)) return false
            row -= step
        }
        row = first
        val end = offsetDp + viewportExtentDp
        while (row in 0 until itemCount && rowTopDp(row) < if (isEmpty(row)) end + edgeDp else end) {
            if (!isMeasured(row)) return false
            row += step
        }
        return true
    }

    fun rowExtentDp(dataRow: Int): Float {
        if (dataRow !in 0 until itemCount) return defaultItemExtentDp
        if (!dynamicHeight) return defaultItemExtentDp
        return if (hasOwnExtent(dataRow)) max(0f, measured[dataRow]) else defaultItemExtentDp
    }

    /** Sum of heights of data rows `0..<count` (dp) in O(log N). */
    fun prefixSumDp(count: Int): Float {
        val k = count.coerceIn(0, itemCount)
        if (k == 0) return 0f
        val base = k.toDouble() * defaultItemExtentDp.toDouble()
        if (!dynamicHeight || bitCap == 0) {
            return base.toFloat()
        }
        val deltaSum = bitQuery(minOf(k, bitCap))
        return max(0.0, base + deltaSum).toFloat()
    }

    /** The rows with the padding around them. */
    fun totalExtentDp(): Float = startPadDp + prefixSumDp(itemCount) + endPadDp

    fun contentExtentDp(): Float {
        val total = totalExtentDp()
        return if (alignToEnd || inverted) max(total, viewportExtentDp) else total
    }

    fun maxScrollDp(): Float = max(0f, contentExtentDp() - viewportExtentDp)

    /** The room before the first item: the padding, and the free space of a short list that is at its end. */
    fun topPadDp(): Float {
        if (!alignToEnd && !inverted) return startPadDp
        return startPadDp + max(0f, viewportExtentDp - totalExtentDp())
    }

    /** Where the rows of an inverted list end. */
    fun rowsEndDp(): Float = contentExtentDp() - endPadDp

    fun adapterPosToDataRow(adapterPos: Int): Int {
        if (adapterPos !in 0 until adapterCount) return -1
        val at = if (inverted) adapterCount - 1 - adapterPos else adapterPos
        return shownRows?.get(at) ?: at
    }

    /** Top (or left when horizontal) content coordinate (dp) of [dataRow] in unified top-down space. */
    fun rowTopDp(dataRow: Int): Float {
        if (itemCount <= 0) return 0f
        val clamped = dataRow.coerceIn(0, itemCount - 1)
        return if (inverted) {
            rowsEndDp() - prefixSumDp(clamped + 1)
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
        holdsTop = false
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
        holdsTop = true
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

    /** The scroll of the app goes on to [targetDp]: the upper edge holds, and a `stickyToBottom` list near its end follows it. */
    fun goesOnTo(targetDp: Float) {
        holdsTop = true
        if (stickyToBottom) isPinnedToBottom = isNearBottom(targetDp)
    }

    /** Where a row or [LIST_GOAL_END] is with the heights known now. */
    fun offsetOf(goal: Int): Float = if (goal == LIST_GOAL_END) maxScrollDp() else scrollOffsetForIndexDp(goal)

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
     * Rows came or went and there are [count] now. The measured heights go with their rows, and the
     * row that the core chose keeps its place. Returns the new scroll offset.
     */
    fun applyRows(rows: BakeListRows, count: Int): Float {
        val distance = if (rows.keepsRow) rowTopDp(rows.oldRow) - currentScrollOffsetDp else 0f
        if (holdsTop) {
            val upper = adapterPosToDataRow(positionForScrollOffset(currentScrollOffsetDp + 0.5f)?.adapterPosition ?: 0)
            holdsTop = rows.keepsRow && !rows.changeBetween(upper, rows.oldRow)
        }
        itemCount = count
        val follows = stickyToBottom && isPinnedToBottom
        goesToEnd = inCommit && (goesToEnd || follows || (rows.atStart && (inverted || stickyToBottom)))
        emptyRowsChanged = emptyRowsChanged || shownRows != null
        shownRows = null
        if (measured.isNotEmpty()) {
            measured = rows.move(measured, count)
            rebuildBit()
        }
        val end = maxScrollDp()
        val target = when {
            follows -> end
            rows.atStart -> if (inverted || stickyToBottom) end else 0f
            rows.keepsRow -> rowTopDp(rows.newRow) - distance
            else -> currentScrollOffsetDp
        }
        currentScrollOffsetDp = limited(target)
        return currentScrollOffsetDp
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
            return ScrollPositionTarget(adapterPosition = 0, offsetFromPaddingDp = 0f - scroll)
        }
        // Binary search the largest adapterPos with adapterPosTopDp(pos) <= scroll.
        var lo = 0
        var hi = adapterCount - 1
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

    /** Marks a row that measures [extentDp] as measured where that moves nothing. False when its height changes. */
    fun recordSameExtent(dataRow: Int, extentDp: Float): Boolean {
        val before = rowExtentDp(dataRow)
        if (abs(extentDp - before) > HEIGHT_EPSILON_DP || (extentDp <= 0f) != (before <= 0f)) return false
        if (dynamicHeight && dataRow in 0 until itemCount && !isMeasured(dataRow)) setMeasured(dataRow, rowExtentDp(dataRow))
        return true
    }

    /**
     * Records a dynamically measured extent for [dataRow] and computes the anchored scroll target.
     */
    fun recordMeasuredExtent(
        dataRow: Int,
        measuredExtentDp: Float,
        currentScrollDp: Float = currentScrollOffsetDp,
    ): RowMeasureUpdate {
        if (!dynamicHeight || dataRow !in 0 until itemCount || !measuredExtentDp.isFinite() || measuredExtentDp < 0f) {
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
        if (recordSameExtent(dataRow, measuredExtentDp)) {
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
        val pushes = pushesContent(dataRow, oldRowTop, oldRowTop + hOld, currentScrollDp)
        setMeasuredExtentInternal(dataRow, measuredExtentDp, hOld)
        if (hOld == 0f) measureRunAgain(dataRow)
        val delta = measuredExtentDp - hOld
        val targetOffset = when {
            !inCommit && stickyToBottom && isPinnedToBottom -> maxScrollDp()
            pushes -> limited(currentScrollDp + delta)
            else -> limited(currentScrollDp)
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

    /** Whether the offset goes along with a new height of [row], so that the rows in view stay. */
    private fun pushesContent(row: Int, top: Float, bottom: Float, scroll: Float): Boolean {
        // A row without a height at the edge where the list starts is not in view, unless the list is at its start.
        if (top == bottom) {
            if (!holdsLowerEdge) return scroll > 0f && top <= scroll + edgeDp
            return maxScrollDp() - scroll <= 0.5f || bottom < scroll + viewportExtentDp - edgeDp
        }
        // From its end a list holds lower edges. A row that the lower edge cuts grows below the reader.
        if (holdsLowerEdge) return bottom <= scroll + viewportExtentDp + edgeDp
        // The estimate of a row was never on the screen, so its first height moves nothing below it.
        // A row that grows later keeps its own top, where it is the first one in view.
        return top < scroll && !(isMeasured(row) && bottom > scroll + edgeDp)
    }

    private fun setMeasuredExtentInternal(dataRow: Int, newExtentDp: Float, oldExtentDp: Float) {
        setMeasured(dataRow, newExtentDp)
        bitAdd(dataRow, newExtentDp.toDouble() - oldExtentDp.toDouble())
    }

    /** One allocation for the rows there are, not one for each row that is measured. */
    private fun setMeasured(dataRow: Int, extentDp: Float) {
        if (dataRow >= measured.size) measured = measured.copyOf(max(itemCount, measured.size * 2))
        val before = measured[dataRow]
        val next = if (extentDp > 0f) extentDp else EMPTY
        measured[dataRow] = next
        if (dataRow == awaitedRow) emptyRowsChanged = true
        if (before >= 0f && next > 0f) return
        if (before < 0f) emptyRows--
        if (before == MARKED) markedRows--
        if (next < 0f) emptyRows++
        emptyRowsChanged = emptyRowsChanged || before != next
    }

    /** One pass: each node of the tree gives its sum to the next one that holds it. */
    private fun rebuildBit() {
        ensureBitCapacity(measured.size)
        bit.fill(0.0)
        emptyRows = 0
        markedRows = 0
        for (i in 1..bitCap) {
            if (hasOwnExtent(i - 1)) bit[i] += max(0f, measured[i - 1]).toDouble() - defaultItemExtentDp
            if (i <= measured.size && measured[i - 1] < 0f) emptyRows++
            if (i <= measured.size && measured[i - 1] == MARKED) markedRows++
            val holder = i + (i and -i)
            if (holder <= bitCap) bit[holder] += bit[i]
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

    private companion object {
        /** Measured, and 0 high. */
        const val EMPTY = -1f

        /** 0 high, and to be measured again. */
        const val MARKED = -2f
    }
}
