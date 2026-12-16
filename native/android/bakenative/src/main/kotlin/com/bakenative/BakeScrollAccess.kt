package com.bakenative

import kotlin.math.max

/**
 * A scroll box as assistive technology sees it. Chromium marks a box whose content overflows it
 * scrollable and lets TalkBack page it forward and back; the scroll a page step makes is the
 * box's own scroll, so the page hears a `scroll` event as for a drag.
 */
internal object BakeScrollAccess {
    /** Whether a box at `pos` of `0..max` can still move forward (or back). */
    fun canMove(pos: Int, max: Int, forward: Boolean): Boolean = if (forward) pos < max else pos > 0

    /** Where one page step forward (or back) goes: a viewport's length, within `0..max`. */
    fun pageStep(pos: Int, max: Int, viewport: Int, forward: Boolean): Int =
        (if (forward) pos + viewport else pos - viewport).coerceIn(0, max(0, max))
}
