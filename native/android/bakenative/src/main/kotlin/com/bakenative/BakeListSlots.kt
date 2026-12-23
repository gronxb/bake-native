package com.bakenative

import java.util.Collections
import java.util.WeakHashMap

internal interface BakeSlotOwner {
    var slotIndex: Int
    var boundRow: Int
    var isBound: Boolean

    fun unbind(release: Boolean = false): Boolean {
        val wasBound = isBound || boundRow >= 0
        isBound = false
        boundRow = -1
        if (release) slotIndex = -1
        return wasBound
    }
}

/** Slot indices are dense. Owners may be sparse until a slot is needed. */
internal class BakeListSlots<S : Any, H : BakeSlotOwner> {
    val items = ArrayList<S>()
    val owners = HashMap<Int, H>()
    private val frames = WeakHashMap<S, FloatArray>()
    private val fresh = Collections.newSetFromMap(WeakHashMap<S, Boolean>())

    fun insert(index: Int, slot: S): Boolean {
        val at = if (index in 0..items.size) index else items.size
        items.add(at, slot)
        if (at == items.lastIndex || owners.isEmpty()) return false
        for (i in items.lastIndex - 1 downTo at) shift(i, i + 1)
        return true
    }

    private fun shift(from: Int, to: Int) {
        val owner = owners.remove(from) ?: return
        owner.slotIndex = to
        owners[to] = owner
    }

    inline fun remove(at: Int, unbind: (Int) -> Unit) {
        if (owners.remove(at)?.unbind(release = true) == true) unbind(at)
        items.removeAt(at)
        for (i in at until items.size) shift(i + 1, i)
    }

    /** A slot that no owner has, or -1. */
    fun freeIndex(): Int = items.indices.firstOrNull { it !in owners } ?: -1

    /**
     * JS has moved the slots to [rows] and shows them already. Each bound owner takes the row of its
     * slot. Returns the rows that stay, or null when an owner has no row of its own there.
     */
    fun follow(rows: IntArray, count: Int): List<ListRowMove>? {
        val bound = owners.filterValues { it.isBound && it.boundRow >= 0 }
        val taken = HashSet<Int>()
        if (bound.keys.any { it >= rows.size || rows[it] !in 0 until count || !taken.add(rows[it]) }) return null
        return bound.map { (index, owner) ->
            ListRowMove(owner.boundRow, rows[index]).also { owner.boundRow = it.to }
        }
    }

    fun forgetFrame(slot: S) {
        frames.remove(slot)
        fresh.remove(slot)
    }

    fun recordFrame(slot: S, width: Float, height: Float) {
        if (!width.isFinite() || !height.isFinite()) return
        val frame = frames.getOrPut(slot) { FloatArray(2) }
        frame[0] = width
        frame[1] = height
        fresh.add(slot)
    }

    fun consumeFrame(slot: S) {
        fresh.remove(slot)
    }

    /**
     * Initial adoption accepts only fresh, identity-bound frames. During recycling a frame
     * may be elided when two rows have equal extents, so reuse cached sizes across binds.
     * Each measurement sees the scroll correction made by the preceding row.
     */
    inline fun measure(
        metrics: BakeListMetrics, horizontal: Boolean, initial: Boolean,
        currentOffset: () -> Float, fallback: (S) -> Float,
        resize: (H, Float) -> Unit, layout: (Float, Float) -> Unit,
    ): Boolean {
        val empty = if (initial) fresh.isEmpty() else items.isEmpty()
        if (!metrics.dynamicHeight || metrics.itemCount <= 0 || empty) {
            if (initial) fresh.clear()
            return false
        }
        var offset = currentOffset()
        var delta = 0f
        var changed = false
        for (i in items.indices) {
            val slot = items[i]
            if (initial && !fresh.remove(slot)) continue
            val holder = owners[i] ?: continue
            val row = holder.boundRow
            if (!holder.isBound || row !in 0 until metrics.itemCount || (initial && row != i)) continue
            val cached = frames[slot]
            val extent = when {
                cached != null -> cached[if (horizontal) 0 else 1]
                initial -> continue
                else -> fallback(slot)
            }
            if (!extent.isFinite() || extent <= 0f) continue
            if (!initial) fresh.remove(slot)
            val update = metrics.recordMeasuredExtent(row, extent, offset)
            if (!update.changed) continue
            changed = true
            delta += update.scrollDeltaDp
            offset = update.newScrollOffsetDp
            resize(holder, extent)
        }
        if (initial) fresh.clear()
        if (changed) layout(delta, offset)
        return changed
    }
}
