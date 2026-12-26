package com.bakenative

import kotlin.math.max
import kotlin.math.min

/** What the panel of [BakeNativeRootView.showsUncaughtErrors] says and where it stands. No Android view here. */
internal class BakeUncaughtErrors {
    private var first = ""
    private var count = 0

    /** The first error, because the ones after it are often only its result. An error in every frame changes one number. */
    fun add(message: String): String {
        if (count == 0) first = message.take(MAX_CHARS)
        if (count < Int.MAX_VALUE) count++
        return if (count == 1) first else "$first\n(+${count - 1} more)"
    }

    companion object {
        const val MAX_LINES = 14
        const val MAX_CHARS = 4000
        const val GAP_DP = 8f

        /** Chromium's console words an error that no code caught like this, and so do our runtime and hosts. */
        fun isUncaught(level: Int, message: String): Boolean = level >= 2 && message.startsWith("Uncaught ")

        /** Lines that fit into [heightPx], at least one. */
        fun linesIn(heightPx: Int, paddingPx: Int, lineHeightPx: Int): Int =
            ((heightPx - 2 * paddingPx) / max(1, lineHeightPx)).coerceIn(1, MAX_LINES)

        /** Below what covers the top of the root, inside its sides, at most half as high as the root. */
        fun place(rootWidthPx: Int, rootHeightPx: Int, leftPx: Int, topPx: Int, rightPx: Int, gapPx: Int): Place {
            val top = max(gapPx, topPx)
            return Place(
                left = leftPx + gapPx,
                top = top,
                width = max(0, rootWidthPx - leftPx - rightPx - 2 * gapPx),
                maxHeight = max(0, min(rootHeightPx / 2, rootHeightPx - top)),
            )
        }
    }

    data class Place(val left: Int, val top: Int, val width: Int, val maxHeight: Int)
}
