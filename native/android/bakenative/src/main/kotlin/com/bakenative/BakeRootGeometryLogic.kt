package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

internal fun resolveDumpLineCount(coreLines: Int, viewLines: Int): Int =
    if (coreLines == 0) 0 else viewLines

internal fun roundDumpMetric(value: Double): Double =
    Math.round(value * 1000.0) / 1000.0

internal fun computeTransformedBoundingBoxDp(
    pts: FloatArray,
    density: Float,
    offsetX: Float = 0f,
    offsetY: Float = 0f,
): DoubleArray {
    if (pts.size < 2 || density <= 0f) return doubleArrayOf(0.0, 0.0, 0.0, 0.0)
    var minX = pts[0] + offsetX
    var maxX = minX
    var minY = pts[1] + offsetY
    var maxY = minY
    var idx = 2
    while (idx + 1 < pts.size) {
        val px = pts[idx] + offsetX
        val py = pts[idx + 1] + offsetY
        if (px < minX) minX = px
        if (px > maxX) maxX = px
        if (py < minY) minY = py
        if (py > maxY) maxY = py
        idx += 2
    }
    return doubleArrayOf(
        minX.toDouble() / density,
        minY.toDouble() / density,
        (maxX - minX).toDouble() / density,
        (maxY - minY).toDouble() / density,
    )
}

internal data class DumpNodeViewMetrics(
    val rectDp: DoubleArray,
    val onScreen: Boolean,
    val dumpLineCount: Int? = null,
    val dumpFontFamily: String? = null,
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
            val rect = metrics.rectDp
            n.put(
                "rect",
                JSONArray(
                    listOf(
                        roundDumpMetric(rect[0]),
                        roundDumpMetric(rect[1]),
                        roundDumpMetric(rect[2]),
                        roundDumpMetric(rect[3]),
                    ),
                ),
            )
            n.put("onScreen", metrics.onScreen)
            if (metrics.dumpLineCount != null) {
                n.put("lines", resolveDumpLineCount(n.optInt("lines", -1), metrics.dumpLineCount))
            }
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

internal fun shouldPaintOuterScrim(
    rootL: Int,
    rootT: Int,
    rootR: Int,
    rootB: Int,
    decorW: Int,
    decorH: Int,
): Boolean = decorW > 0 && decorH > 0 && !(rootL <= 0 && rootT <= 0 && rootR >= decorW && rootB >= decorH)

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
