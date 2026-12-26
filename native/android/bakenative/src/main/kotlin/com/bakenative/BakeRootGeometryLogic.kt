package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

internal data class DumpNodeViewMetrics(
    val onScreen: Boolean,
    val dumpFontFamily: String? = null,
    /** The lines the view really drew. Null: the view has not drawn this text, or keeps no layout of it. */
    val drawnLines: Int? = null,
    /** The view drew the lines of the core, so there is no count of its own to compare. */
    val coreLines: Boolean = false,
)

internal fun enrichLayoutDumpJson(
    rawJson: String,
    lookupMetrics: (nodePtr: Long, textNodePtr: Long) -> DumpNodeViewMetrics?,
): String {
    val obj = JSONObject(rawJson)
    val nodes = obj.optJSONArray("nodes") ?: JSONArray()
    for (i in 0 until nodes.length()) {
        val n = nodes.getJSONObject(i)
        val ptr = n.optLong("node_ptr", 0L)
        val textPtr = n.optLong("text_node_ptr", ptr)
        val metrics = if (ptr != 0L) lookupMetrics(ptr, textPtr) else null
        if (metrics != null) {
            // `lines` stays the core's, `null` included. The view's own line breaking goes beside it.
            metrics.drawnLines?.let { n.put("drawnLines", it) }
            if (metrics.coreLines) n.put("coreLines", true)
            // Keep core's CSS rect. Android view bounds have already been snapped for paint.
            n.put("onScreen", metrics.onScreen)
            if (metrics.dumpFontFamily != null) {
                n.put("font", metrics.dumpFontFamily)
            }
        }
        n.remove("node_ptr")
        n.remove("text_node_ptr")
    }
    obj.put("source", "android")
    return obj.toString()
}

internal fun isDarkLuminance(argb: Int, threshold: Double = 128.0): Boolean {
    val r = (argb ushr 16) and 0xFF
    val g = (argb ushr 8) and 0xFF
    val b = argb and 0xFF
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) < threshold
}

internal fun evaluateFixedScrimCandidate(
    childWidth: Int,
    childHeight: Int,
    vpW: Int,
    vpH: Int,
    isFixed: Boolean,
    bgArgb: Int,
    effAlphaMul: Float,
    allowZeroAlpha: Boolean,
): Int? {
    if (vpW <= 1 || vpH <= 1) return null
    val minW = vpW * 0.95f
    val minH = vpH * 0.95f
    val maxNonFixedH = vpH * 1.15f
    val coversViewport = childWidth >= minW && childHeight >= minH
    if (!coversViewport || (!isFixed && childHeight > maxNonFixedH)) return null
    val bgA = ((bgArgb ushr 24) and 0xFF) / 255f
    val effA = (bgA * effAlphaMul).coerceIn(0f, 1f)
    val alphaMatches = if (allowZeroAlpha) {
        (isFixed && bgA in 0.05f..0.95f && effA <= 0.95f) || effA in 0.05f..0.95f
    } else {
        effA in 0.05f..0.95f
    }
    if (!alphaMatches) return null
    val r = ((bgArgb ushr 16) and 0xFF) / 255f
    val g = ((bgArgb ushr 8) and 0xFF) / 255f
    val b = (bgArgb and 0xFF) / 255f
    val lum = 0.2126f * r + 0.7152f * g + 0.0722f * b
    if (lum >= 0.35f) return null
    val alphaByte = (effA * 255f).roundToInt().coerceIn(0, 255)
    return (alphaByte shl 24) or (bgArgb and 0x00FFFFFF)
}

/**
 * Where the free area ends above a bottom [bar]. It ends at the [keyboard] only for a root that ends
 * there too: the host made that page shorter. A card that reaches under the keyboard stays a card.
 */
internal fun bottomFreeOfBars(decorH: Int, bar: Int, keyboard: Int, rootB: Int): Int {
    val keyboardTop = decorH - keyboard
    return if (keyboard > bar && abs(rootB - keyboardTop) <= 1) keyboardTop else decorH - bar
}

/**
 * Whether a dark fixed layer also dims what is around the root (in the decor's pixels): only for a root
 * that covers all the window's bars leave free ([freeL] … [freeB]). A smaller root is a card in the app's
 * own screen, and its layer ends at its edge. 1 px of difference is rounding.
 */
internal fun shouldPaintOuterScrim(
    rootL: Int,
    rootT: Int,
    rootR: Int,
    rootB: Int,
    decorW: Int,
    decorH: Int,
    freeL: Int = 0,
    freeT: Int = 0,
    freeR: Int = decorW,
    freeB: Int = decorH,
): Boolean {
    if (freeR <= freeL || freeB <= freeT) return false
    if (rootL <= 0 && rootT <= 0 && rootR >= decorW && rootB >= decorH) return false
    return rootL <= freeL + 1 && rootT <= freeT + 1 && rootR >= freeR - 1 && rootB >= freeB - 1
}

internal class BakeTapOutsideTracker(private val touchSlopPx: Int) {
    private var downRawX: Float = 0f
    private var downRawY: Float = 0f
    var moved: Boolean = false
        private set

    fun onDown(rawX: Float, rawY: Float) {
        downRawX = rawX
        downRawY = rawY
        moved = false
    }

    fun onMove(rawX: Float, rawY: Float): Boolean {
        if (!moved && (abs(rawX - downRawX) > touchSlopPx || abs(rawY - downRawY) > touchSlopPx)) {
            moved = true
        }
        return moved
    }

    fun onCancel() {
        moved = false
    }

    fun consumeWasTap(): Boolean {
        val wasTap = !moved
        moved = false
        return wasTap
    }

    companion object {
        fun isPointInsideRect(x: Float, y: Float, left: Int, top: Int, width: Int, height: Int): Boolean =
            x >= left && x <= left + width && y >= top && y <= top + height
    }
}
