package com.bakenative

import kotlin.math.abs
import kotlin.math.max
import org.junit.rules.ExternalResource

/**
 * Test-only stand-in for `bake_core::list_masonry::MasonryLayout` in JVM unit tests, which run
 * without `libbakenative.so` (mirrors `CoreListGoals.kt`). Production Android code always runs
 * against Rust `bake-core` via [BakeMasonryRule].
 */
class CoreMasonryRule : ExternalResource() {
    private val native = BakeMasonryRule.core
    private val handles = HashMap<Long, State>()
    private var nextId = 1L

    /** How many times Android code queried the core masonry bridge. */
    var questions = 0
        private set

    private fun <T> answer(value: T): T {
        questions++
        return value
    }

    override fun before() {
        BakeMasonryRule.core = object : BakeMasonryRule.Core {
            override fun create(
                itemCount: Int,
                defaultHeight: Float,
                dynamicHeight: Boolean,
                numColumns: Int,
                columnGap: Float,
                rowGap: Float,
            ): Long = answer(nextId++).also { id ->
                handles[id] = State(itemCount, defaultHeight, dynamicHeight, numColumns, columnGap, rowGap)
            }

            override fun destroy(handle: Long) {
                questions++
                handles.remove(handle)
            }

            override fun syncConfig(
                handle: Long,
                itemCount: Int,
                defaultHeight: Float,
                dynamicHeight: Boolean,
                numColumns: Int,
                columnGap: Float,
                rowGap: Float,
                scrollY: Float,
                viewportH: Float,
                edge: Float,
            ): Float = answer(
                handles[handle]?.syncConfig(
                    itemCount, defaultHeight, dynamicHeight, numColumns, columnGap, rowGap, scrollY, viewportH, edge,
                ) ?: scrollY,
            )

            override fun applyEdits(
                handle: Long,
                edits: IntArray,
                newCount: Int,
                scrollY: Float,
                viewportH: Float,
                keepOld: Int,
                keepNew: Int,
            ): Float = answer(handles[handle]?.applyEdits(edits, newCount, scrollY, viewportH, keepOld, keepNew) ?: scrollY)

            override fun setFullWidthRows(
                handle: Long, rows: IntArray, scrollY: Float, viewportH: Float, edge: Float,
            ): Float = answer(handles[handle]?.setFullWidthRows(rows, scrollY, viewportH, edge) ?: scrollY)

            override fun setMeasured(
                handle: Long,
                row: Int,
                measuredH: Float,
                scrollY: Float,
                viewportH: Float,
                edge: Float,
                outScroll: FloatArray,
            ): Boolean {
                val st = handles[handle] ?: return answer(false)
                val (changed, nextScroll) = st.setMeasured(row, measuredH, scrollY, viewportH, edge)
                outScroll[0] = nextScroll
                return answer(changed)
            }

            override fun itemsInBand(
                handle: Long,
                minY: Float,
                maxY: Float,
                viewportW: Float,
                outIndices: IntArray,
                outFrames: FloatArray,
            ): Int = answer(handles[handle]?.itemsInBand(minY, maxY, viewportW, outIndices, outFrames) ?: 0)

            override fun itemFrame(handle: Long, row: Int, viewportW: Float, outFrame: FloatArray) {
                questions++
                handles[handle]?.itemFrame(row, viewportW, outFrame)
            }

            override fun totalHeight(handle: Long): Float = answer(handles[handle]?.totalHeight ?: 0f)

            override fun columnWidth(handle: Long, viewportW: Float): Float =
                answer(handles[handle]?.columnWidth(viewportW) ?: 0f)

            override fun topAnchor(handle: Long, scrollY: Float, viewportH: Float, edge: Float): Int =
                answer(handles[handle]?.topAnchor(scrollY, viewportH, edge) ?: -1)

            override fun isMeasured(handle: Long, row: Int): Boolean =
                answer(handles[handle]?.isMeasured(row) ?: false)
        }
    }

    override fun after() {
        BakeMasonryRule.core = native
        handles.clear()
    }

    private class State(
        count: Int,
        defaultHeight: Float,
        var dynamic: Boolean,
        numColumns: Int,
        columnGap: Float,
        rowGap: Float,
    ) {
        var itemCount = max(0, count)
        var defaultExtent = max(1f, defaultHeight)
        var cols = numColumns.coerceIn(1, 64)
        var colGap = max(0f, columnGap)
        var rGap = max(0f, rowGap)
        var heights = FloatArray(itemCount) { defaultExtent }
        var fullWidth = emptySet<Int>()
        var measured = BooleanArray(itemCount)
        var assigned = IntArray(itemCount) { -1 }
        var itemCol = IntArray(itemCount)
        var itemTop = FloatArray(itemCount)
        var colEnd = FloatArray(cols)
        var colNextY = FloatArray(cols)
        var colItems = Array(cols) { ArrayList<Int>() }
        var totalHeight = 0f

        init {
            recomputeAll()
        }

        fun columnWidth(vpW: Float): Float =
            if (cols <= 1) max(0f, vpW) else max(0f, (vpW - (cols - 1) * colGap) / cols)

        fun itemFrame(row: Int, vpW: Float, out: FloatArray) {
            if (row !in 0 until itemCount) {
                out[0] = 0f; out[1] = 0f; out[2] = 0f; out[3] = defaultExtent
                return
            }
            val cw = columnWidth(vpW)
            val c = itemCol[row]
            out[0] = if (cols <= 1 || c <= 0) 0f else c * (cw + colGap)
            out[1] = itemTop[row]
            out[2] = if (row in fullWidth) vpW else cw
            out[3] = heights[row]
        }

        fun isMeasured(row: Int): Boolean = !dynamic || (row in 0 until itemCount && measured[row])

        private fun recomputeAll() {
            colEnd = FloatArray(cols)
            colNextY = FloatArray(cols)
            colItems = Array(cols) { ArrayList() }
            totalHeight = 0f
            for (i in 0 until itemCount) {
                if (i in fullWidth) {
                    itemCol[i] = 0
                    itemTop[i] = if (heights[i] > 0f) colNextY.maxOrNull()!! else totalHeight
                    colItems[0].add(i)
                    if (heights[i] > 0f) {
                        totalHeight = itemTop[i] + heights[i]
                        colEnd.fill(totalHeight)
                        colNextY.fill(totalHeight + rGap)
                    }
                    continue
                }
                var c = assigned[i]
                if (c < 0 || c >= cols) {
                    c = 0
                    var bestY = colEnd[0]
                    for (k in 1 until cols) if (colEnd[k] < bestY - 1e-4f) { bestY = colEnd[k]; c = k }
                }
                val h = heights[i]
                val top = if (h > 0f) colNextY[c] else colEnd[c]
                itemCol[i] = c
                itemTop[i] = top
                colItems[c].add(i)
                if (h > 0f) {
                    val bottom = top + h
                    colEnd[c] = bottom
                    colNextY[c] = bottom + rGap
                    if (bottom > totalHeight) totalHeight = bottom
                }
            }
        }

        fun topAnchor(scrollY: Float, vpH: Float, edge: Float): Int {
            if (itemCount == 0 || vpH <= 0f) return -1
            var best = -1
            var bestTop = Float.POSITIVE_INFINITY
            for (c in 0 until cols) {
                for (idx in colItems[c]) {
                    if (itemTop[idx] + heights[idx] <= scrollY + edge) continue
                    val t = itemTop[idx]
                    if (t < scrollY + vpH && (t < bestTop - 0.5f || (abs(t - bestTop) <= 0.5f && (best < 0 || idx < best)))) {
                        bestTop = t
                        best = idx
                    }
                    break
                }
            }
            return best
        }

        fun itemsInBand(minY: Float, maxY: Float, vpW: Float, outIdx: IntArray, outFrames: FloatArray): Int {
            val found = ArrayList<Int>()
            for (c in 0 until cols) {
                for (idx in colItems[c]) {
                    if (itemTop[idx] + heights[idx] <= minY) continue
                    if (itemTop[idx] >= maxY && heights[idx] > 0f) break
                    if (itemTop[idx] > maxY) break
                    found.add(idx)
                }
            }
            found.sort()
            val cw = columnWidth(vpW)
            val writeCount = minOf(found.size, outIdx.size, outFrames.size / 4)
            for (i in 0 until writeCount) {
                val idx = found[i]
                outIdx[i] = idx
                val base = i * 4
                val c = itemCol[idx]
                outFrames[base] = if (cols <= 1 || c <= 0) 0f else c * (cw + colGap)
                outFrames[base + 1] = itemTop[idx]
                outFrames[base + 2] = if (idx in fullWidth) vpW else cw
                outFrames[base + 3] = heights[idx]
            }
            return found.size
        }

        fun syncConfig(
            nextCount: Int, nextDef: Float, nextDyn: Boolean, nextCols: Int,
            nextColGap: Float, nextRowGap: Float, scrollY: Float, vpH: Float, edge: Float,
        ): Float {
            val nCols = nextCols.coerceIn(1, 64)
            val colsChanged = nCols != cols
            val gapChanged = abs(nextColGap - colGap) > 0.01f || abs(nextRowGap - rGap) > 0.01f
            val anchor = if (scrollY > 0f && (colsChanged || gapChanged)) topAnchor(scrollY, vpH, edge) else -1
            val dist = if (anchor >= 0) itemTop[anchor] - scrollY else 0f
            cols = nCols; colGap = max(0f, nextColGap); rGap = max(0f, nextRowGap)
            defaultExtent = max(1f, nextDef); dynamic = nextDyn; itemCount = max(0, nextCount)
            heights = FloatArray(itemCount) { defaultExtent }
            measured = BooleanArray(itemCount)
            assigned = IntArray(itemCount) { -1 }
            itemCol = IntArray(itemCount); itemTop = FloatArray(itemCount)
            recomputeAll()
            val maxS = max(0f, totalHeight - vpH)
            return if (anchor in 0 until itemCount) (itemTop[anchor] - dist).coerceIn(0f, maxS) else scrollY.coerceIn(0f, maxS)
        }

        fun applyEdits(edits: IntArray, newCount: Int, scrollY: Float, vpH: Float, keepOld: Int, keepNew: Int): Float {
            val dist = if (keepOld in 0 until itemCount) itemTop[keepOld] - scrollY else 0f
            val nh = FloatArray(newCount) { defaultExtent }
            val nm = BooleanArray(newCount)
            var oi = 0; var ni = 0
            for (e in edits.indices step 3) {
                val at = edits[e]
                while (oi < at && oi < itemCount && ni < newCount) { nh[ni] = heights[oi]; nm[ni] = measured[oi]; oi++; ni++ }
                oi = minOf(itemCount, oi + edits[e + 1]); ni = minOf(newCount, ni + edits[e + 2])
            }
            while (oi < itemCount && ni < newCount) { nh[ni] = heights[oi]; nm[ni] = measured[oi]; oi++; ni++ }
            itemCount = newCount; heights = nh; measured = nm
            assigned = IntArray(newCount) { -1 }; itemCol = IntArray(newCount); itemTop = FloatArray(newCount)
            recomputeAll()
            for (i in 0 until newCount) if (measured[i]) assigned[i] = itemCol[i]
            val maxS = max(0f, totalHeight - vpH)
            return when {
                keepOld == -2 && keepNew == -2 -> 0f
                keepOld >= 0 && keepNew in 0 until newCount -> (itemTop[keepNew] - dist).coerceIn(0f, maxS)
                else -> scrollY.coerceIn(0f, maxS)
            }
        }

        fun setFullWidthRows(rows: IntArray, scrollY: Float, vpH: Float, edge: Float): Float {
            val next = rows.toSet()
            if (next == fullWidth) return scrollY
            val anchor = topAnchor(scrollY, vpH, edge)
            val before = itemTop.getOrNull(anchor) ?: 0f
            for (row in heights.indices) {
                if ((row in next) != (row in fullWidth)) {
                    heights[row] = defaultExtent
                    measured[row] = false
                }
            }
            fullWidth = next
            assigned.fill(-1)
            recomputeAll()
            val delta = if (anchor >= 0 && scrollY > 0f) itemTop[anchor] - before else 0f
            return (scrollY + delta).coerceIn(0f, max(0f, totalHeight - vpH))
        }

        fun setMeasured(row: Int, h: Float, scrollY: Float, vpH: Float, edge: Float): Pair<Boolean, Float> {
            if (!dynamic || row !in 0 until itemCount) return false to scrollY
            val cur = heights[row]
            val was = measured[row]
            val changed = abs(h - cur) > 0.5f || (h == 0f) != (cur == 0f)
            if (!changed && was) return false to scrollY
            val anchor = if (scrollY > 0f) topAnchor(scrollY, vpH, edge) else -1
            val oldTop = if (anchor >= 0) itemTop[anchor] else 0f
            if (changed) heights[row] = h
            measured[row] = true
            if (!was) { assigned[row] = -1; recomputeAll(); assigned[row] = itemCol[row] }
            else { if (assigned[row] < 0) assigned[row] = itemCol[row]; recomputeAll() }
            val maxS = max(0f, totalHeight - vpH)
            val nextS = if (changed && anchor >= 0 && anchor != row) (scrollY + (itemTop[anchor] - oldTop)).coerceIn(0f, maxS) else scrollY.coerceIn(0f, maxS)
            return changed to nextS
        }
    }
}
