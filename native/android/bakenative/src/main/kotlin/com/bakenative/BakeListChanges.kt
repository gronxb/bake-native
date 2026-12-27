package com.bakenative

import kotlin.math.abs

internal val BakeListMetrics.pinned: Boolean get() = stickyToBottom && isPinnedToBottom

internal enum class ListConfigChange {
    EMPTY, WAIT, UNCHANGED, RESET, INSERT, REMOVE;

    fun rangeStart(inverted: Boolean, before: Int, after: Int): Int =
        if (inverted) 0 else minOf(before, after)

    fun anchor(metrics: BakeListMetrics, wasPinned: Boolean, previous: Float, target: Float): Float? =
        when (this) {
            RESET -> metrics.initialAnchor(target)
            INSERT -> when {
                wasPinned -> metrics.maxScrollDp()
                metrics.inverted && abs(target - previous) > 0.5f -> target
                else -> null
            }
            REMOVE -> metrics.maxScrollDp().takeIf { wasPinned || metrics.currentScrollOffsetDp > it }
            else -> null
        }

    inline fun correctAfterLayout(wasPinned: Boolean, metrics: BakeListMetrics, offset: () -> Float): Boolean =
        this == INSERT && wasPinned && abs(metrics.maxScrollDp() - offset()) > 0.5f
}

internal fun listConfigChange(
    before: Int, after: Int, primed: Boolean, ready: Boolean, orientationChanged: Boolean, heightChanged: Boolean,
): ListConfigChange = when {
    after == 0 -> ListConfigChange.EMPTY
    !ready -> ListConfigChange.WAIT
    !primed || orientationChanged || heightChanged || before == 0 -> ListConfigChange.RESET
    after > before -> ListConfigChange.INSERT
    after < before -> ListConfigChange.REMOVE
    else -> ListConfigChange.UNCHANGED
}

internal fun BakeListMetrics.initialAnchor(target: Float = currentScrollOffsetDp): Float? =
    if (pinned) maxScrollDp() else target.takeIf { it > 0f }

internal fun BakeListMetrics.flagAnchor(inversionChanged: Boolean, initialized: Boolean): Float? = when {
    masonry -> currentScrollOffsetDp
    pinned -> maxScrollDp()
    initialized || (inversionChanged && currentScrollOffsetDp > 0f) -> currentScrollOffsetDp
    else -> null
}

internal fun BakeListMetrics.gapsChanged(columnGapDp: Float, rowGapDp: Float): Boolean =
    abs(this.columnGapDp - columnGapDp.coerceAtLeast(0f)) > 0.01f ||
        abs(this.rowGapDp - rowGapDp.coerceAtLeast(0f)) > 0.01f

internal fun BakeListMetrics.flagsNeedReset(wasInverted: Boolean, wasMasonry: Boolean, wasColumns: Int): Boolean =
    wasInverted != inverted || wasMasonry != masonry || (masonry && wasColumns != numColumns)

internal fun BakeListMetrics.flagsNeedLayout(previous: Int, initialized: Boolean): Boolean {
    val changed = previous xor flags
    return initialized || pinned ||
        changed and (LIST_FLAG_DYNAMIC_HEIGHT or LIST_FLAG_INVERTED or LIST_FLAG_MASONRY) != 0 ||
        (masonry && changed and (LIST_COLUMNS_MASK shl LIST_COLUMNS_SHIFT) != 0) ||
        (!inverted && changed and LIST_FLAG_ALIGN_END != 0)
}

/** Compare to the last event actually delivered. Sub-threshold movements accumulate. */
internal class BakeListScrollEvents {
    private var emitted = false
    private var lastX = 0f
    private var lastY = 0f
    private var lastWidth = 0f
    private var lastHeight = 0f
    private var lastViewportW = 0f
    private var lastViewportH = 0f
    private var lastEnd = false

    fun changed(x: Float, y: Float, width: Float, height: Float, vpW: Float, vpH: Float, end: Boolean): Boolean {
        val changed = !emitted || end != lastEnd || abs(x - lastX) > 0.01f || abs(y - lastY) > 0.01f ||
            abs(width - lastWidth) > 0.01f || abs(height - lastHeight) > 0.01f ||
            abs(vpW - lastViewportW) > 0.01f || abs(vpH - lastViewportH) > 0.01f
        if (!changed) return false
        emitted = true
        lastX = x
        lastY = y
        lastWidth = width
        lastHeight = height
        lastViewportW = vpW
        lastViewportH = vpH
        lastEnd = end
        return true
    }
}
