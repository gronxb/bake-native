package com.bakenative

import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Thin Android wrapper over Rust `bake_core::list_masonry::MasonryLayout` via [BakeMasonryRule].
 * All placement, column locking, gap math, and scroll anchoring live once in `bake-core`.
 * Uses reusable caller-owned scratch arrays so scroll frames allocate zero bytes.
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
    var defaultExtentDp: Float = max(1f, defaultExtentDp)
        private set
    var dynamic: Boolean = dynamic
        private set
    var numColumns: Int = numColumns.coerceIn(1, 64)
        private set
    var columnGapDp: Float = max(0f, columnGapDp)
        private set
    var rowGapDp: Float = max(0f, rowGapDp)
        private set

    private var handle: Long = BakeMasonryRule.core.create(
        this.itemCount,
        this.defaultExtentDp,
        this.dynamic,
        this.numColumns,
        this.columnGapDp,
        this.rowGapDp,
    )

    private val scalarScroll = FloatArray(1)
    private val frameScratch = FloatArray(4)
    internal var bandIndices = IntArray(64)
        private set
    internal var bandFrames = FloatArray(256)
        private set

    val totalExtentDp: Float
        get() = if (handle == 0L) 0f else BakeMasonryRule.core.totalHeight(handle)

    fun close() {
        val h = handle
        if (h != 0L) {
            handle = 0L
            BakeMasonryRule.core.destroy(h)
        }
    }

    fun columnWidthDp(viewportWidthDp: Float): Float =
        if (handle == 0L) 0f else BakeMasonryRule.core.columnWidth(handle, max(0f, viewportWidthDp))

    fun itemLeftDp(row: Int, viewportWidthDp: Float): Float {
        if (handle == 0L || row !in 0 until itemCount) return 0f
        BakeMasonryRule.core.itemFrame(handle, row, max(0f, viewportWidthDp), frameScratch)
        return frameScratch[0]
    }

    fun itemTopDp(row: Int): Float {
        if (handle == 0L || row !in 0 until itemCount) return 0f
        BakeMasonryRule.core.itemFrame(handle, row, 0f, frameScratch)
        return frameScratch[1]
    }

    fun itemExtentDp(row: Int): Float {
        if (handle == 0L || row !in 0 until itemCount) return defaultExtentDp
        BakeMasonryRule.core.itemFrame(handle, row, 0f, frameScratch)
        return frameScratch[3]
    }

    fun isMeasured(row: Int): Boolean =
        if (handle == 0L || row !in 0 until itemCount) false else BakeMasonryRule.core.isMeasured(handle, row)

    /**
     * Populates [bandIndices] and [bandFrames] (`[x, y, w, h]` per item) for items intersecting
     * `[minY, maxY]` in a single zero-allocation JNI call and returns the item count.
     */
    fun queryBand(minY: Float, maxY: Float, viewportWidthDp: Float): Int {
        val h = handle
        if (h == 0L || itemCount == 0 || maxY < minY) return 0
        var total = BakeMasonryRule.core.itemsInBand(h, minY, maxY, max(0f, viewportWidthDp), bandIndices, bandFrames)
        if (total > bandIndices.size) {
            val nextCap = max(total, bandIndices.size * 2)
            bandIndices = IntArray(nextCap)
            bandFrames = FloatArray(nextCap * 4)
            total = BakeMasonryRule.core.itemsInBand(h, minY, maxY, max(0f, viewportWidthDp), bandIndices, bandFrames)
        }
        return total
    }

    fun syncConfig(
        nextCount: Int,
        nextDefault: Float,
        nextDynamic: Boolean,
        nextColumns: Int,
        nextColGap: Float,
        nextRowGap: Float,
        scrollY: Float,
        viewportHeight: Float,
        edge: Float,
    ): Float {
        itemCount = max(0, nextCount)
        defaultExtentDp = max(1f, nextDefault)
        dynamic = nextDynamic
        numColumns = nextColumns.coerceIn(1, 64)
        columnGapDp = max(0f, nextColGap)
        rowGapDp = max(0f, nextRowGap)
        val h = handle
        if (h == 0L) return 0f
        return BakeMasonryRule.core.syncConfig(
            h, itemCount, defaultExtentDp, dynamic, numColumns,
            columnGapDp, rowGapDp, scrollY, viewportHeight, edge,
        )
    }

    fun applyRows(rows: BakeListRows, newCount: Int, scrollY: Float, viewportHeight: Float): Float {
        itemCount = max(0, newCount)
        val h = handle
        if (h == 0L) return 0f
        return BakeMasonryRule.core.applyEdits(
            h, rows.edits, itemCount, scrollY, viewportHeight, rows.oldRow, rows.newRow,
        )
    }

    private var hasUsedSpans = false

    fun setFullWidthRows(rows: IntArray, scrollY: Float, viewportHeight: Float, edge: Float): Float {
        if (handle == 0L) return scrollY
        hasUsedSpans = hasUsedSpans || rows.isNotEmpty()
        return BakeMasonryRule.core.setFullWidthRows(handle, rows, scrollY, viewportHeight, edge)
    }

    // A recycled slot can still carry its height from before it changed width, even after clearing spans.
    fun acceptsWidth(row: Int, width: Float, viewport: Float, pixel: Float): Boolean {
        if (!hasUsedSpans || viewport <= 0f) return true
        BakeMasonryRule.core.itemFrame(handle, row, viewport, frameScratch)
        return kotlin.math.abs(width - frameScratch[2]) <= pixel
    }

    fun setMeasured(
        row: Int,
        measuredExtentDp: Float,
        scrollY: Float,
        viewportHeight: Float,
        edge: Float,
    ): RowMeasureUpdate {
        val h = handle
        if (h == 0L || !dynamic || row !in 0 until itemCount || !measuredExtentDp.isFinite() || measuredExtentDp < 0f) {
            val existing = itemExtentDp(row)
            return RowMeasureUpdate(false, existing, existing, 0f, itemTopDp(row), scrollY, 0f)
        }
        BakeMasonryRule.core.itemFrame(h, row, 0f, frameScratch)
        val oldTop = frameScratch[1]
        val curH = frameScratch[3]
        scalarScroll[0] = scrollY
        val changed = BakeMasonryRule.core.setMeasured(
            h, row, measuredExtentDp, scrollY, viewportHeight, edge, scalarScroll,
        )
        val nextScroll = scalarScroll[0]
        val nextH = if (changed) itemExtentDp(row) else curH
        return RowMeasureUpdate(
            changed = changed,
            oldExtentDp = curH,
            newExtentDp = nextH,
            deltaDp = if (changed) nextH - curH else 0f,
            oldRowTopDp = oldTop,
            newScrollOffsetDp = nextScroll,
            scrollDeltaDp = nextScroll - scrollY,
        )
    }
}

/**
 * Thin [RecyclerView.LayoutManager] consuming core-resolved `(x, y, w, h)` frames from
 * [BakeMasonryLayout]. Reuses flat scratch buffers and binary search over sorted visible indices
 * so steady-state scrolling allocates zero bytes.
 */
internal class BakeMasonryLayoutManager(
    private val density: Float,
    private val metrics: BakeListMetrics,
) : RecyclerView.LayoutManager() {
    var scrollOffsetPx: Int = 0
        private set

    private var alreadyAttached = BooleanArray(64)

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
        scrollToOffsetDp(metrics.scrollOffsetForIndexDp(position))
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
        val count = masonry.queryBand(max(0f, scrollDp - overscanDp), scrollDp + vpH + overscanDp, vpW)
        val indices = masonry.bandIndices
        val frames = masonry.bandFrames
        for (k in 0 until count) {
            val pos = indices[k]
            if (pos >= itemCount) continue
            val view = recycler.getViewForPosition(pos)
            addView(view)
            val base = k * 4
            layoutItemView(view, frames[base], frames[base + 1], frames[base + 2], frames[base + 3])
        }
    }

    private fun recycleAndFill(recycler: RecyclerView.Recycler, masonry: BakeMasonryLayout) {
        val vpW = viewportWidthDp()
        val vpH = viewportHeightDp()
        if (vpW <= 0f || vpH <= 0f) return
        val overscanDp = max(vpH * 0.5f, masonry.defaultExtentDp * 2f)
        val scrollDp = scrollOffsetDp()
        val count = masonry.queryBand(max(0f, scrollDp - overscanDp), scrollDp + vpH + overscanDp, vpW)
        val indices = masonry.bandIndices
        val frames = masonry.bandFrames
        if (alreadyAttached.size < count) {
            alreadyAttached = BooleanArray(max(count, alreadyAttached.size * 2))
        }
        for (k in 0 until count) alreadyAttached[k] = false

        // `indices[0 until count]` is sorted ascending by bake-core: binary search with zero allocations.
        for (i in childCount - 1 downTo 0) {
            val child = getChildAt(i) ?: continue
            val pos = getPosition(child)
            val slot = indices.binarySearch(pos, 0, count)
            if (slot < 0) {
                removeAndRecycleView(child, recycler)
            } else {
                alreadyAttached[slot] = true
            }
        }
        for (k in 0 until count) {
            if (alreadyAttached[k]) continue
            val pos = indices[k]
            if (pos >= itemCount) continue
            val view = recycler.getViewForPosition(pos)
            addView(view)
            val base = k * 4
            layoutItemView(view, frames[base], frames[base + 1], frames[base + 2], frames[base + 3])
        }
    }

    private fun layoutItemView(view: View, xDp: Float, yDp: Float, wDp: Float, hDp: Float) {
        val leftPx = paddingLeft + (xDp * density).roundToInt()
        val topPx = paddingTop + (yDp * density).roundToInt() - scrollOffsetPx
        val widthPx = max(1, (wDp * density).roundToInt())
        val heightPx = max(0, (hDp * density).roundToInt())
        view.measure(
            View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(heightPx, View.MeasureSpec.EXACTLY),
        )
        layoutDecorated(view, leftPx, topPx, leftPx + widthPx, topPx + heightPx)
    }
}
