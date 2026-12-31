package com.bakenative

import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.abs

internal interface BakeSlotOwner {
    var slotIndex: Int
    var boundRow: Int
    var isBound: Boolean

    /** [BakeListSlots.clock] when it got its row. */
    var boundAt: Int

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
    class Frame(var width: Float = 0f, var height: Float = 0f, var at: Int = 0)

    private val frames = WeakHashMap<S, Frame>()

    /** Counts binds and frames, to tell which came first. */
    private var clock = 0
    private var turn = 0

    /** A bind has a slot that may still show the row before it: [measure] left it out. */
    var refused = false
        private set

    /** JavaScript hears of no bind yet. Until it does, a slot shows the row with its own number. */
    var waitsForJs = false

    /** JavaScript hears now. [tell] gets each slot that has another row than it shows, and draws that row. */
    fun tellRows(tell: (Int, Int) -> Unit) {
        for (i in items.indices) {
            val owner = owners[i] ?: continue
            if (!owner.isBound || owner.boundRow == i) continue
            bound(owner)
            tell(i, owner.boundRow)
        }
        // Only now: the slots that come later in the loop still showed another row.
        waitsForJs = false
    }

    /** JavaScript has drawn the rows of all earlier binds. */
    fun beginTurn() {
        turn = ++clock
        refused = false
    }

    fun bound(owner: H) {
        owner.boundAt = ++clock
    }

    /** A row that is 0 high gives its slot away, so an old frame would close it for good. */
    fun showsItsRow(frame: Frame, owner: H): Boolean {
        val shows = frame.at > owner.boundAt || owner.boundAt < turn
        if (!shows) refused = true
        return shows
    }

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

    fun shows(row: Int): Boolean {
        for (owner in owners.values) if (owner.isBound && owner.boundRow == row) return true
        return false
    }

    fun boundRowsAreMeasured(metrics: BakeListMetrics): Boolean {
        if (!metrics.dynamicHeight) return true
        for (owner in owners.values) if (owner.isBound && !metrics.isMeasured(owner.boundRow)) return false
        return true
    }

    /** A slot that no view has, or -1. */
    fun free(): Int {
        for (i in items.indices) if (i !in owners) return i
        return -1
    }

    /**
     * A free slot for [row], or the one of another [view], in the slot order of `bake-core/src/list_empty_rows.rs`.
     * The farthest row comes first. -1 when it finds none: a row on the screen that has a height keeps its slot, and an
     * empty row there loses it only to a row with a height.
     */
    inline fun slotFor(row: Int, view: H, isEmpty: (Int) -> Boolean, isOffscreen: (H) -> Boolean): Int {
        val free = free()
        if (free >= 0) return free
        var bestIdx = -1
        var bestRank = -1
        var bestDist = -1
        for ((idx, owner) in owners) {
            if (idx !in items.indices || owner === view) continue
            val rank = if (!owner.isBound || isOffscreen(owner)) 2 else if (isEmpty(owner.boundRow)) 1 else 0
            val dist = abs(owner.boundRow - row)
            if (rank > bestRank || (rank == bestRank && dist > bestDist)) {
                bestIdx = idx
                bestRank = rank
                bestDist = dist
            }
        }
        return if (bestRank >= (if (isEmpty(row)) 2 else 1)) bestIdx else -1
    }

    fun forgetFrame(slot: S) {
        frames.remove(slot)
        fresh.remove(slot)
    }

    fun recordFrame(slot: S, width: Float, height: Float) {
        if (!width.isFinite() || !height.isFinite()) return
        val frame = frames.getOrPut(slot) { Frame() }
        frame.width = width
        frame.height = height
        frame.at = ++clock
        fresh.add(slot)
    }

    /** Whether the last frame of the slot at [index] is 0 high. */
    fun isFlat(index: Int, horizontal: Boolean): Boolean {
        val frame = frames[items[index]] ?: return false
        return (if (horizontal) frame.width else frame.height) == 0f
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
        viewportWidth: Float = 0f,
    ): Boolean {
        val empty = if (initial) fresh.isEmpty() else items.isEmpty()
        if (!metrics.dynamicHeight || metrics.itemCount <= 0 || empty) {
            if (initial) fresh.clear()
            return false
        }
        var offset = 0f
        var delta = 0f
        var changed = false
        for (i in items.indices) {
            val slot = items[i]
            if (initial && !fresh.remove(slot)) continue
            val holder = owners[i] ?: continue
            val row = holder.boundRow
            if (!holder.isBound || row !in 0 until metrics.itemCount || ((initial || waitsForJs) && row != i)) continue
            val cached = frames[slot]
            if (metrics.masonryLayout?.acceptsWidth(row, cached?.width ?: 0f, viewportWidth, metrics.pixelDp) == false) continue
            val extent = when {
                cached != null -> if (horizontal) cached.width else cached.height
                initial -> continue
                else -> fallback(slot)
            }
            if (!extent.isFinite() || extent < 0f) continue
            // Without a frame it was never laid out.
            if (extent == 0f && (cached == null || (!initial && !waitsForJs && !showsItsRow(cached, holder)))) continue
            if (!initial) fresh.remove(slot)
            // Each frame comes here for each visible row, and most change none: no object before the first change.
            if (metrics.recordSameExtent(row, extent)) continue
            if (!changed) offset = currentOffset()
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
