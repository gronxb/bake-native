package com.bakenative

/** A list option after the six column bits. It does not affect placement or stop a smooth scroll. */
internal const val LIST_FLAG_VISIBLE_ITEMS = 1 shl 11

/**
 * Query the settled geometry once after the host finishes binding, measuring and scrolling rows.
 * Keep the last result private so a callback that changes the list cannot mutate it.
 */
internal class BakeListVisibility(
    private val metrics: BakeListMetrics,
    private val ready: () -> Boolean,
    private val enqueue: (Runnable) -> Unit,
) : Runnable {
    private var queued = false
    private var previous: IntArray? = null
    private var rows = IntArray(0)
    private var count = 0

    var enabled = false
        set(value) {
            if (value == field) return
            field = value
            if (value) changed() else previous = null
        }

    var send: ((String) -> Unit)? = null
        set(value) {
            field = value
            if (value == null) previous = null else changed()
        }

    fun changed() {
        if (!enabled || queued || send == null || !ready()) return
        queued = true
        enqueue(this)
    }

    override fun run() {
        queued = false
        val report = send ?: return
        if (!enabled || !ready() || metrics.viewportExtentDp <= 0f) return
        val start = metrics.currentScrollOffsetDp
        collect(start, start + metrics.viewportExtentDp)
        val last = previous
        if (last != null && last.size == count && (0 until count).all { rows[it] == last[it] }) return
        val snapshot = rows.copyOf(count)
        previous = snapshot
        report(snapshot.joinToString(separator = ",", prefix = "{\"indices\":[", postfix = "]}"))
    }

    private fun add(row: Int) {
        if (count == rows.size) rows = rows.copyOf(maxOf(8, count * 2))
        rows[count++] = row
    }

    private fun collect(start: Float, end: Float) {
        count = 0
        metrics.masonryLayout?.let { layout ->
            // The core returns data indices in ascending order. It includes zero-height rows
            // for measurement, but they have no area on screen.
            val n = layout.queryBand(start, end, 0f)
            for (i in 0 until n) {
                val top = layout.bandFrames[4 * i + 1]
                val height = layout.bandFrames[4 * i + 3]
                if (height > 0f && top < end && top + height > start) add(layout.bandIndices[i])
            }
            return
        }

        // Adapter positions always run from the top down, including for inverted lists.
        // Search by bottom so even a fraction of a pixel at the edge counts.
        var lo = 0
        var hi = metrics.adapterCount
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            val row = metrics.adapterPosToDataRow(mid)
            if (metrics.rowTopDp(row) + metrics.rowExtentDp(row) <= start) lo = mid + 1 else hi = mid
        }
        for (position in lo until metrics.adapterCount) {
            val row = metrics.adapterPosToDataRow(position)
            val top = metrics.rowTopDp(row)
            if (top >= end) break
            val height = metrics.rowExtentDp(row)
            if (height > 0f && top + height > start) add(row)
        }
        if (metrics.inverted) rows.reverse(0, count)
    }
}
