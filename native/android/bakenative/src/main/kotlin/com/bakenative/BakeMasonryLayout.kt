package com.bakenative

import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Pure shortest-column masonry layout engine for [BakeListMetrics] (Android).
 * Pinned to the exact same placement, gap, and scroll-anchor invariants as Web JS, GPUI Rust, and UIKit Swift.
 */
internal class BakeMasonryLayout(
    count: Int = 0,
    defaultExtentDp: Float = 200f,
    dynamic: Boolean = true,
    numColumns: Int = 2,
    columnGapDp: Float = 0f,
    rowGapDp: Float = 0f,
) {
    var itemCount: Int = max(0, count)
        private set
    var defaultExtentDp: Float = if (defaultExtentDp.isFinite() && defaultExtentDp > 0f) defaultExtentDp else 200f
        private set
    var dynamic: Boolean = dynamic
        private set
    var numColumns: Int = numColumns.coerceIn(1, 64)
        private set
    var columnGapDp: Float = if (columnGapDp.isFinite() && columnGapDp > 0f) columnGapDp else 0f
        private set
    var rowGapDp: Float = if (rowGapDp.isFinite() && rowGapDp > 0f) rowGapDp else 0f
        private set

    private var heights = FloatArray(itemCount) { this.defaultExtentDp }
    private var measured = BooleanArray(itemCount)
    private var assignedCol = IntArray(itemCount) { -1 }
    private var itemCol = IntArray(itemCount)
    private var itemTop = FloatArray(itemCount)
    private var colEnd = FloatArray(this.numColumns)
    private var colNextY = FloatArray(this.numColumns)
    private var columnItems: Array<IntArrayList> = Array(this.numColumns) { IntArrayList() }

    var totalExtentDp: Float = 0f
        private set

    init {
        recomputeAll()
    }

    fun columnWidthDp(viewportWidthDp: Float): Float {
        val vw = max(0f, viewportWidthDp)
        if (numColumns <= 1) return vw
        return max(0f, (vw - (numColumns - 1) * columnGapDp) / numColumns.toFloat())
    }

    fun columnLeftDp(col: Int, viewportWidthDp: Float): Float {
        if (numColumns <= 1 || col <= 0) return 0f
        return col * (columnWidthDp(viewportWidthDp) + columnGapDp)
    }

    fun itemColumn(row: Int): Int = if (row in 0 until itemCount) itemCol[row] else 0

    fun itemLeftDp(row: Int, viewportWidthDp: Float): Float = columnLeftDp(itemColumn(row), viewportWidthDp)

    fun itemTopDp(row: Int): Float = if (row in 0 until itemCount) itemTop[row] else 0f

    fun itemExtentDp(row: Int): Float = if (row in 0 until itemCount) heights[row] else defaultExtentDp

    fun isMeasured(row: Int): Boolean = !dynamic || (row in 0 until itemCount && measured[row])

    private fun pickShortestColumn(): Int {
        var best = 0
        var bestY = colEnd[0]
        for (c in 1 until numColumns) {
            if (colEnd[c] < bestY - 1e-4f) {
                bestY = colEnd[c]
                best = c
            }
        }
        return best
    }

    private fun placeItem(i: Int) {
        val assigned = assignedCol[i]
        val c = if (assigned in 0 until numColumns) assigned else pickShortestColumn()
        val h = heights[i]
        val top = if (h > 0f) colNextY[c] else colEnd[c]
        itemCol[i] = c
        itemTop[i] = top
        columnItems[c].add(i)
        if (h > 0f) {
            val bottom = top + h
            colEnd[c] = bottom
            colNextY[c] = bottom + rowGapDp
            if (bottom > totalExtentDp) totalExtentDp = bottom
        }
    }

    private fun recomputeAll() {
        colEnd = FloatArray(numColumns)
        colNextY = FloatArray(numColumns)
        columnItems = Array(numColumns) { IntArrayList() }
        totalExtentDp = 0f
        for (i in 0 until itemCount) {
            placeItem(i)
        }
    }

    private fun firstInColumn(list: IntArrayList, minY: Float): Int {
        var lo = 0
        var hi = list.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            val idx = list[mid]
            if (itemTop[idx] + heights[idx] <= minY) lo = mid + 1 else hi = mid
        }
        return lo
    }

    fun itemsInBand(minY: Float, maxY: Float): IntArray {
        if (itemCount == 0 || maxY < minY) return IntArray(0)
        val out = IntArrayList()
        for (c in 0 until numColumns) {
            val list = columnItems[c]
            var pos = firstInColumn(list, minY)
            while (pos < list.size) {
                val idx = list[pos]
                if (itemTop[idx] >= maxY && heights[idx] > 0f) break
                if (itemTop[idx] > maxY) break
                out.add(idx)
                pos++
            }
        }
        val result = out.toIntArray()
        result.sort()
        return result
    }

    fun topVisibleAnchor(scrollY: Float, viewportHeight: Float, edge: Float): Int {
        if (itemCount == 0 || viewportHeight <= 0f) return -1
        var best = -1
        var bestTop = Float.POSITIVE_INFINITY
        for (c in 0 until numColumns) {
            val list = columnItems[c]
            val pos = firstInColumn(list, scrollY + edge)
            if (pos < list.size) {
                val idx = list[pos]
                val t = itemTop[idx]
                if (t < scrollY + viewportHeight && (t < bestTop - 0.5f || (abs(t - bestTop) <= 0.5f && (best < 0 || idx < best)))) {
                    bestTop = t
                    best = idx
                }
            }
        }
        return best
    }

    fun syncConfig(
        nextCount: Int,
        nextDefault: Float,
        nextDynamic: Boolean,
        nextCols: Int,
        nextColGap: Float,
        nextRowGap: Float,
        scrollY: Float,
        viewportHeight: Float,
        edge: Float,
    ): Float {
        val n = max(0, nextCount)
        val dh = if (nextDefault.isFinite() && nextDefault > 0f) nextDefault else 200f
        val cols = nextCols.coerceIn(1, 64)
        val cg = if (nextColGap.isFinite() && nextColGap > 0f) nextColGap else 0f
        val rg = if (nextRowGap.isFinite() && nextRowGap > 0f) nextRowGap else 0f

        val columnsChanged = cols != numColumns
        val gapChanged = abs(cg - columnGapDp) > 0.01f || abs(rg - rowGapDp) > 0.01f
        val estChanged = abs(dh - defaultExtentDp) > 0.01f || nextDynamic != dynamic

        var anchorIdx = -1
        var anchorDist = 0f
        if (scrollY > 0f && (columnsChanged || gapChanged)) {
            anchorIdx = topVisibleAnchor(scrollY, viewportHeight, edge)
            if (anchorIdx >= 0) anchorDist = itemTop[anchorIdx] - scrollY
        }

        val oldCount = itemCount
        numColumns = cols
        columnGapDp = cg
        rowGapDp = rg
        defaultExtentDp = dh
        dynamic = nextDynamic
        itemCount = n

        if (!columnsChanged && !gapChanged && !estChanged && n >= oldCount) {
            if (n > oldCount) {
                heights = heights.copyOf(n).also { for (i in oldCount until n) it[i] = dh }
                measured = measured.copyOf(n)
                assignedCol = assignedCol.copyOf(n).also { for (i in oldCount until n) it[i] = -1 }
                itemCol = itemCol.copyOf(n)
                itemTop = itemTop.copyOf(n)
                for (i in oldCount until n) placeItem(i)
            }
        } else if (!columnsChanged && !estChanged && n < oldCount) {
            heights = heights.copyOf(n)
            measured = measured.copyOf(n)
            assignedCol = assignedCol.copyOf(n)
            itemCol = itemCol.copyOf(n)
            itemTop = itemTop.copyOf(n)
            recomputeAll()
        } else if (!columnsChanged && !estChanged && gapChanged) {
            recomputeAll()
        } else {
            heights = FloatArray(n) { dh }
            measured = BooleanArray(n)
            assignedCol = IntArray(n) { -1 }
            itemCol = IntArray(n)
            itemTop = FloatArray(n)
            recomputeAll()
        }

        val maxScroll = max(0f, totalExtentDp - viewportHeight)
        if (n == 0) return 0f
        if (anchorIdx in 0 until n) {
            return (itemTop[anchorIdx] - anchorDist).coerceIn(0f, maxScroll)
        }
        return scrollY.coerceIn(0f, maxScroll)
    }

    fun applyRows(rows: BakeListRows, nextCount: Int, scrollY: Float, viewportHeight: Float): Float {
        val distance = if (rows.keepsRow) itemTopDp(rows.oldRow) - scrollY else 0f
        val nextHeights = FloatArray(nextCount) { defaultExtentDp }
        val nextMeasured = BooleanArray(nextCount)
        var oldI = 0
        var newI = 0
        val edits = rows.edits
        var e = 0
        while (e + 2 < edits.size) {
            val at = edits[e]
            val removed = edits[e + 1]
            val added = edits[e + 2]
            while (oldI < at && oldI < itemCount && newI < nextCount) {
                nextHeights[newI] = heights[oldI]
                nextMeasured[newI] = measured[oldI]
                oldI++
                newI++
            }
            oldI = min(itemCount, oldI + removed)
            newI = min(nextCount, newI + added)
            e += 3
        }
        while (oldI < itemCount && newI < nextCount) {
            nextHeights[newI] = heights[oldI]
            nextMeasured[newI] = measured[oldI]
            oldI++
            newI++
        }
        itemCount = nextCount
        heights = nextHeights
        measured = nextMeasured
        assignedCol = IntArray(nextCount) { -1 }
        itemCol = IntArray(nextCount)
        itemTop = FloatArray(nextCount)
        recomputeAll()
        for (i in 0 until nextCount) {
            if (measured[i]) assignedCol[i] = itemCol[i]
        }
        val maxScroll = max(0f, totalExtentDp - viewportHeight)
        return when {
            rows.atStart -> 0f
            rows.keepsRow -> (itemTopDp(rows.newRow) - distance).coerceIn(0f, maxScroll)
            else -> scrollY.coerceIn(0f, maxScroll)
        }
    }

    fun setMeasured(
        row: Int,
        extentDp: Float,
        scrollY: Float,
        viewportHeight: Float,
        edge: Float,
    ): RowMeasureUpdate {
        if (!dynamic || row !in 0 until itemCount || !extentDp.isFinite() || extentDp < 0f) {
            return RowMeasureUpdate(false, defaultExtentDp, defaultExtentDp, 0f, 0f, scrollY, 0f)
        }
        val nextH = if (extentDp == 0f) 0f else max(1f, extentDp)
        val curH = heights[row]
        val oldTop = itemTop[row]
        val wasMeasured = measured[row]
        val diff = nextH - curH
        val sizeChanged = abs(diff) > HEIGHT_EPSILON_DP || (nextH == 0f) != (curH == 0f)

        measured[row] = true
        if (!sizeChanged && wasMeasured) {
            return RowMeasureUpdate(false, curH, curH, 0f, oldTop, scrollY, 0f)
        }

        val anchor = if (scrollY > 0f) topVisibleAnchor(scrollY, viewportHeight, edge) else -1
        val anchorOldTop = if (anchor >= 0) itemTop[anchor] else 0f

        if (sizeChanged) heights[row] = nextH
        if (!wasMeasured) {
            assignedCol[row] = -1
            recomputeAll()
            assignedCol[row] = itemCol[row]
        } else {
            if (assignedCol[row] < 0) assignedCol[row] = itemCol[row]
            recomputeAll()
        }

        val maxScroll = max(0f, totalExtentDp - viewportHeight)
        val nextScroll = if (sizeChanged && anchor >= 0 && anchor != row) {
            (scrollY + (itemTop[anchor] - anchorOldTop)).coerceIn(0f, maxScroll)
        } else {
            scrollY.coerceIn(0f, maxScroll)
        }
        return RowMeasureUpdate(
            changed = sizeChanged,
            oldExtentDp = curH,
            newExtentDp = heights[row],
            deltaDp = if (sizeChanged) diff else 0f,
            oldRowTopDp = oldTop,
            newScrollOffsetDp = nextScroll,
            scrollDeltaDp = nextScroll - scrollY,
        )
    }

    private class IntArrayList {
        private var data = IntArray(8)
        var size = 0
            private set

        fun add(value: Int) {
            if (size == data.size) data = data.copyOf(data.size * 2)
            data[size++] = value
        }

        operator fun get(index: Int): Int = data[index]

        fun toIntArray(): IntArray = data.copyOf(size)
    }
}

/**
 * Custom [RecyclerView.LayoutManager] backed directly by [BakeMasonryLayout], giving Android
 * 1:1 geometric parity with Web, GPUI, and iOS UIKit (shortest-column placement, exact gaps,
 * per-column binary-search virtualization, and anchor-preserving dynamic resizing).
 */
internal class BakeMasonryLayoutManager(
    private val density: Float,
    private val metrics: BakeListMetrics,
) : RecyclerView.LayoutManager() {
    var scrollOffsetPx: Int = 0
        private set

    override fun generateDefaultLayoutParams(): RecyclerView.LayoutParams =
        RecyclerView.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT)

    override fun canScrollVertically(): Boolean = true

    override fun canScrollHorizontally(): Boolean = false

    fun scrollOffsetDp(): Float = scrollOffsetPx.toFloat() / density

    fun scrollToOffsetDp(offsetDp: Float) {
        val maxPx = maxScrollPx()
        scrollOffsetPx = (offsetDp * density).roundToInt().coerceIn(0, maxPx)
        requestLayout()
    }

    private fun viewportWidthDp(): Float = max(0, width - paddingLeft - paddingRight).toFloat() / density

    private fun viewportHeightDp(): Float = max(0, height - paddingTop - paddingBottom).toFloat() / density

    private fun maxScrollPx(): Int {
        val contentPx = (metrics.contentExtentDp() * density).roundToInt()
        val vpPx = max(0, height - paddingTop - paddingBottom)
        return max(0, contentPx - vpPx)
    }

    override fun onLayoutChildren(recycler: RecyclerView.Recycler, state: RecyclerView.State) {
        val masonry = metrics.masonryLayout
        if (masonry == null || itemCount == 0) {
            detachAndScrapAttachedViews(recycler)
            scrollOffsetPx = 0
            return
        }
        scrollOffsetPx = scrollOffsetPx.coerceIn(0, maxScrollPx())
        detachAndScrapAttachedViews(recycler)
        fillVisible(recycler, masonry)
    }

    override fun scrollVerticallyBy(dy: Int, recycler: RecyclerView.Recycler, state: RecyclerView.State): Int {
        val masonry = metrics.masonryLayout ?: return 0
        if (itemCount == 0 || dy == 0) return 0
        val old = scrollOffsetPx
        val next = (old + dy).coerceIn(0, maxScrollPx())
        val consumed = next - old
        if (consumed == 0) return 0
        scrollOffsetPx = next
        offsetChildrenVertical(-consumed)
        recycleAndFill(recycler, masonry)
        return consumed
    }

    override fun scrollToPosition(position: Int) {
        val targetDp = metrics.scrollOffsetForIndexDp(position)
        scrollToOffsetDp(targetDp)
    }

    override fun computeVerticalScrollOffset(state: RecyclerView.State): Int = scrollOffsetPx

    override fun computeVerticalScrollExtent(state: RecyclerView.State): Int =
        max(0, height - paddingTop - paddingBottom)

    override fun computeVerticalScrollRange(state: RecyclerView.State): Int =
        max(computeVerticalScrollExtent(state), (metrics.contentExtentDp() * density).roundToInt())

    private fun fillVisible(recycler: RecyclerView.Recycler, masonry: BakeMasonryLayout) {
        val vpW = viewportWidthDp()
        val vpH = viewportHeightDp()
        if (vpW <= 0f || vpH <= 0f) return
        val overscanDp = max(vpH * 0.5f, masonry.defaultExtentDp * 2f)
        val scrollDp = scrollOffsetDp()
        val visible = masonry.itemsInBand(max(0f, scrollDp - overscanDp), scrollDp + vpH + overscanDp)
        val colWidthPx = max(1, (masonry.columnWidthDp(vpW) * density).roundToInt())
        for (pos in visible) {
            if (pos >= itemCount) continue
            val view = recycler.getViewForPosition(pos)
            addView(view)
            layoutItemView(view, pos, masonry, vpW, colWidthPx)
        }
    }

    private fun recycleAndFill(recycler: RecyclerView.Recycler, masonry: BakeMasonryLayout) {
        val vpW = viewportWidthDp()
        val vpH = viewportHeightDp()
        if (vpW <= 0f || vpH <= 0f) return
        val overscanDp = max(vpH * 0.5f, masonry.defaultExtentDp * 2f)
        val scrollDp = scrollOffsetDp()
        val visible = masonry.itemsInBand(max(0f, scrollDp - overscanDp), scrollDp + vpH + overscanDp)
        val visibleSet = HashSet<Int>(visible.size * 2)
        for (pos in visible) visibleSet.add(pos)

        val attached = HashSet<Int>(childCount * 2)
        for (i in childCount - 1 downTo 0) {
            val child = getChildAt(i) ?: continue
            val pos = getPosition(child)
            if (pos !in visibleSet) {
                removeAndRecycleView(child, recycler)
            } else {
                attached.add(pos)
            }
        }
        val colWidthPx = max(1, (masonry.columnWidthDp(vpW) * density).roundToInt())
        for (pos in visible) {
            if (pos >= itemCount || pos in attached) continue
            val view = recycler.getViewForPosition(pos)
            addView(view)
            layoutItemView(view, pos, masonry, vpW, colWidthPx)
        }
    }

    private fun layoutItemView(
        view: View,
        pos: Int,
        masonry: BakeMasonryLayout,
        vpW: Float,
        colWidthPx: Int,
    ) {
        val leftPx = paddingLeft + (masonry.itemLeftDp(pos, vpW) * density).roundToInt()
        val topPx = paddingTop + (masonry.itemTopDp(pos) * density).roundToInt() - scrollOffsetPx
        val heightPx = max(0, (masonry.itemExtentDp(pos) * density).roundToInt())
        view.measure(
            View.MeasureSpec.makeMeasureSpec(colWidthPx, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(heightPx, View.MeasureSpec.EXACTLY),
        )
        layoutDecorated(view, leftPx, topPx, leftPx + colWidthPx, topPx + heightPx)
    }
}
