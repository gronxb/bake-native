package com.bakenative

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

internal data class BoxVisualFlags(
    var borderStyleKind: Int = 0, var borderSidesMask: Int = 0,
    var borderIsRing: Boolean = false, var paddingBoxClip: Boolean = false, var solidBorder: Boolean = false,
    var leftWidth: Float = 0f, var topWidth: Float = 0f, var rightWidth: Float = 0f, var bottomWidth: Float = 0f,
)

internal fun decodeBorderStyleFlags(borderStyle: Int, borderWidthPx: Float, out: BoxVisualFlags = BoxVisualFlags()): BoxVisualFlags {
    val borderStyleKind = borderStyle and 0x0F
    val sidesRaw = (borderStyle ushr 4) and 0x0F
    val sidesMask = if (sidesRaw == 0) 0x0F else sidesRaw
    val isRing = (borderStyle and 0x200) != 0
    val paddingClip = !isRing && (borderStyle and 0x100) != 0 && sidesRaw != 0 && borderWidthPx > 0f
    out.borderStyleKind = borderStyleKind
    out.borderSidesMask = sidesMask
    out.borderIsRing = isRing
    out.paddingBoxClip = paddingClip
    out.solidBorder = borderStyleKind == 0
    out.leftWidth = if ((sidesMask and 8) != 0) borderWidthPx else 0f
    out.topWidth = if ((sidesMask and 1) != 0) borderWidthPx else 0f
    out.rightWidth = if ((sidesMask and 2) != 0) borderWidthPx else 0f
    out.bottomWidth = if ((sidesMask and 4) != 0) borderWidthPx else 0f
    return out
}

internal fun computeClampedRadii(
    radii: FloatArray, w: Float, h: Float, inset: Float = 0f, out: FloatArray = FloatArray(8),
): FloatArray {
    val maxR = max(0f, min(w, h) * 0.5f - inset)
    for (i in 0 until 8) out[i] = max(0f, min(radii[i] - inset, maxR))
    return out
}

/** Inner radii (x, y per corner) of the padding box (CSS Backgrounds 3 §5.2). */
internal fun computePaddingBoxRadii(radii: FloatArray, w: Float, h: Float, sideWidths: FloatArray, resolved: Boolean = false): FloatArray {
    val outer = if (resolved) radii else computeClampedRadii(radii, w, h)
    val l = sideWidths[0]; val t = sideWidths[1]; val r = sideWidths[2]; val b = sideWidths[3]
    return floatArrayOf(
        max(0f, outer[0] - l), max(0f, outer[1] - t),
        max(0f, outer[2] - r), max(0f, outer[3] - t),
        max(0f, outer[4] - r), max(0f, outer[5] - b),
        max(0f, outer[6] - l), max(0f, outer[7] - b),
    )
}

internal fun computeRingOuterRadii(innerRadii: FloatArray, borderWidthPx: Float): FloatArray =
    FloatArray(8) { i -> val r = innerRadii[i]; if (r > 0f) r + borderWidthPx else 0f }

/** Whether positive border widths differ across sides (`border-width: 2px 8px`). */
internal fun hasUnequalBorderSides(sideWidths: FloatArray): Boolean {
    var first = -1f
    for (w in sideWidths) if (w > 0f) { if (first < 0f) first = w else if (w != first) return true }
    return false
}

internal fun isCircleFill(w: Float, h: Float, uniformRadiusPx: Float): Boolean {
    if (w <= 0f || h <= 0f || uniformRadiusPx <= 0f) return false
    val half = min(w, h) * 0.5f
    return abs(w - h) <= 0.5f && uniformRadiusPx >= half - 0.5f
}

internal data class ShadowSpec(val active: Boolean, val effectiveAlpha: Int, val effectiveColorArgb: Int, val blurSigmaPx: Float)

internal fun computeShadowSpec(colorArgb: Int, offsetXPx: Float, offsetYPx: Float, radiusPx: Float, opacity: Float): ShadowSpec {
    val rawAlpha = (colorArgb ushr 24) and 0xFF
    val effAlpha = when {
        rawAlpha == 0 -> 0
        rawAlpha == 255 -> (opacity.coerceIn(0f, 1f) * 255f).roundToInt().coerceIn(0, 255)
        abs(rawAlpha / 255f - opacity) < 0.015f -> rawAlpha
        else -> (rawAlpha * opacity.coerceIn(0f, 1f)).roundToInt().coerceIn(0, 255)
    }
    val active = effAlpha > 0 && (radiusPx > 0f || offsetXPx != 0f || offsetYPx != 0f)
    val effectiveColor = (effAlpha shl 24) or (colorArgb and 0x00FFFFFF)
    val blurSigma = if (active && radiusPx > 0f) max(0.5f, radiusPx * 0.5f) else 0f
    return ShadowSpec(active, effAlpha, effectiveColor, blurSigma)
}

internal fun computeBorderDashIntervals(borderStyleKind: Int, borderWidthPx: Float): FloatArray? = when (borderStyleKind) {
    1 -> floatArrayOf(max(2f, borderWidthPx * 3f), max(2f, borderWidthPx * 2f))
    2 -> floatArrayOf(max(1f, borderWidthPx), max(2f, borderWidthPx * 1.5f))
    else -> null
}

internal data class LinearGradientEndpoints(val x0: Float, val y0: Float, val x1: Float, val y1: Float)

internal fun computeLinearGradientEndpoints(angleDeg: Float, w: Float, h: Float): LinearGradientEndpoints {
    val rad = Math.toRadians(angleDeg.toDouble())
    val dx = sin(rad).toFloat()
    val dy = -cos(rad).toFloat()
    val halfLen = (abs(w * dx) + abs(h * dy)) * 0.5f
    val cx = w * 0.5f; val cy = h * 0.5f
    return LinearGradientEndpoints(cx - dx * halfLen, cy - dy * halfLen, cx + dx * halfLen, cy + dy * halfLen)
}

internal fun backgroundImageCacheKey(bundleAssetPrefix: String?, bundleDirPath: String?, url: String): String =
    "${bundleAssetPrefix.orEmpty()}|${bundleDirPath.orEmpty()}|$url"

internal data class BackgroundImageLayout(
    val drawW: Float, val drawH: Float,
    val scaleX: Float, val scaleY: Float,
    val originX: Float, val originY: Float,
    val colStart: Int, val colEnd: Int,
    val rowStart: Int, val rowEnd: Int,
)

internal fun computeBackgroundImageLayout(
    boxW: Float, boxH: Float,
    bitmapW: Int, bitmapH: Int,
    naturalWDp: Float, naturalHDp: Float,
    density: Float,
    padL: Float, padT: Float, padR: Float, padB: Float,
    sizeMode: Int, repeatMode: Int,
    widthAuto: Boolean, heightAuto: Boolean,
    widthPct: Float, widthPx: Float, heightPct: Float, heightPx: Float,
    posXPct: Float, posXPx: Float, posYPct: Float, posYPx: Float,
): BackgroundImageLayout? {
    if (bitmapW <= 0 || bitmapH <= 0 || boxW <= 0f || boxH <= 0f) return null
    val pw = max(0f, boxW - padL - padR)
    val ph = max(0f, boxH - padT - padB)
    if (pw <= 0f || ph <= 0f) return null

    val natW = max(1f, (if (naturalWDp > 0f) naturalWDp else bitmapW.toFloat()) * density)
    val natH = max(1f, (if (naturalHDp > 0f) naturalHDp else bitmapH.toFloat()) * density)
    val drawW: Float
    val drawH: Float
    when (sizeMode) {
        1 -> { val s = max(pw / natW, ph / natH); drawW = natW * s; drawH = natH * s }
        2 -> { val s = min(pw / natW, ph / natH); drawW = natW * s; drawH = natH * s }
        else -> {
            val tw = if (!widthAuto) pw * widthPct + widthPx * density else -1f
            val th = if (!heightAuto) ph * heightPct + heightPx * density else -1f
            when {
                tw >= 0f && th >= 0f -> { drawW = tw; drawH = th }
                tw >= 0f -> { drawW = tw; drawH = tw * (natH / natW) }
                th >= 0f -> { drawW = th * (natW / natH); drawH = th }
                else -> { drawW = natW; drawH = natH }
            }
        }
    }
    if (drawW < 0.5f || drawH < 0.5f) return null
    val sx = drawW / bitmapW.toFloat()
    val sy = drawH / bitmapH.toFloat()
    val originX = padL + (pw - drawW) * posXPct + posXPx * density
    val originY = padT + (ph - drawH) * posYPct + posYPx * density
    val repX = (repeatMode and 1) != 0
    val repY = (repeatMode and 2) != 0
    val colStart = if (repX) floor((-originX) / drawW).toInt() else 0
    val colEnd = if (repX) floor((boxW - 0.001f - originX) / drawW).toInt() else 0
    val rowStart = if (repY) floor((-originY) / drawH).toInt() else 0
    val rowEnd = if (repY) floor((boxH - 0.001f - originY) / drawH).toInt() else 0
    return BackgroundImageLayout(drawW, drawH, sx, sy, originX, originY, colStart, colEnd, rowStart, rowEnd)
}

internal interface BakeSvgPathSink {
    fun moveTo(x: Float, y: Float)
    fun lineTo(x: Float, y: Float)
    fun cubicTo(x1: Float, y1: Float, x2: Float, y2: Float, x: Float, y: Float)
    fun quadTo(x1: Float, y1: Float, x: Float, y: Float)
    fun close()
}

internal object BakeSvgPathParser {
    fun parse(d: String, sink: BakeSvgPathSink) {
        val t = Tokens(d)
        var cmd = ' '
        var x = 0f; var y = 0f; var sx = 0f; var sy = 0f
        var cx = 0f; var cy = 0f
        var prev = ' '
        while (true) {
            t.skip()
            if (t.done()) break
            if (t.peekCommand()) cmd = t.command()
            else if (cmd == ' ') throw IllegalArgumentException("path starts without a command")
            val rel = cmd.isLowerCase()
            val ox = if (rel) x else 0f
            val oy = if (rel) y else 0f
            when (cmd.uppercaseChar()) {
                'M' -> { x = ox + t.num(); y = oy + t.num(); sink.moveTo(x, y); sx = x; sy = y; cmd = if (rel) 'l' else 'L' }
                'L' -> { x = ox + t.num(); y = oy + t.num(); sink.lineTo(x, y) }
                'H' -> { x = ox + t.num(); sink.lineTo(x, y) }
                'V' -> { y = oy + t.num(); sink.lineTo(x, y) }
                'C' -> {
                    val x1 = ox + t.num(); val y1 = oy + t.num(); val x2 = ox + t.num(); val y2 = oy + t.num()
                    x = ox + t.num(); y = oy + t.num(); sink.cubicTo(x1, y1, x2, y2, x, y); cx = x2; cy = y2
                }
                'S' -> {
                    val smooth = prev.uppercaseChar() == 'C' || prev.uppercaseChar() == 'S'
                    val x1 = if (smooth) 2 * x - cx else x; val y1 = if (smooth) 2 * y - cy else y
                    val x2 = ox + t.num(); val y2 = oy + t.num()
                    x = ox + t.num(); y = oy + t.num(); sink.cubicTo(x1, y1, x2, y2, x, y); cx = x2; cy = y2
                }
                'Q' -> {
                    val x1 = ox + t.num(); val y1 = oy + t.num()
                    x = ox + t.num(); y = oy + t.num(); sink.quadTo(x1, y1, x, y); cx = x1; cy = y1
                }
                'T' -> {
                    val smooth = prev.uppercaseChar() == 'Q' || prev.uppercaseChar() == 'T'
                    val x1 = if (smooth) 2 * x - cx else x; val y1 = if (smooth) 2 * y - cy else y
                    x = ox + t.num(); y = oy + t.num(); sink.quadTo(x1, y1, x, y); cx = x1; cy = y1
                }
                'A' -> {
                    val rx = t.num(); val ry = t.num(); val rot = t.num(); val large = t.flag(); val sweep = t.flag()
                    val ex = ox + t.num(); val ey = oy + t.num()
                    arc(sink, x, y, ex, ey, rx, ry, rot, large, sweep); x = ex; y = ey
                }
                'Z' -> { sink.close(); x = sx; y = sy }
                else -> throw IllegalArgumentException("unknown path command $cmd")
            }
            prev = cmd
        }
    }

    private fun arc(
        sink: BakeSvgPathSink, x0: Float, y0: Float, x1: Float, y1: Float,
        rxIn: Float, ryIn: Float, angle: Float, large: Boolean, sweep: Boolean,
    ) {
        if (x0 == x1 && y0 == y1) return
        var rx = abs(rxIn).toDouble(); var ry = abs(ryIn).toDouble()
        if (rx == 0.0 || ry == 0.0) { sink.lineTo(x1, y1); return }
        val phi = Math.toRadians(angle.toDouble())
        val cosP = cos(phi); val sinP = sin(phi)
        val dx = (x0 - x1) / 2.0; val dy = (y0 - y1) / 2.0
        val x1p = cosP * dx + sinP * dy; val y1p = -sinP * dx + cosP * dy
        val lambda = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry)
        if (lambda > 1) { rx *= sqrt(lambda); ry *= sqrt(lambda) }
        val num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
        val den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
        var coef = sqrt(max(0.0, num / den))
        if (large == sweep) coef = -coef
        val cxp = coef * rx * y1p / ry; val cyp = -coef * ry * x1p / rx
        val cx = cosP * cxp - sinP * cyp + (x0 + x1) / 2.0
        val cy = sinP * cxp + cosP * cyp + (y0 + y1) / 2.0
        fun ang(ux: Double, uy: Double, vx: Double, vy: Double) = atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        val t1 = ang(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry)
        var dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
        if (!sweep && dt > 0) dt -= 2 * Math.PI else if (sweep && dt < 0) dt += 2 * Math.PI
        val n = ceil(abs(dt) / (Math.PI / 2)).toInt().coerceAtLeast(1)
        val step = dt / n
        val k = 4.0 / 3.0 * tan(step / 4)
        var a = t1
        for (i in 0 until n) {
            val b = a + step
            val (cA, sA) = cos(a) to sin(a)
            val (cB, sB) = cos(b) to sin(b)
            fun px(ux: Double, uy: Double) = (cx + rx * ux * cosP - ry * uy * sinP).toFloat()
            fun py(ux: Double, uy: Double) = (cy + rx * ux * sinP + ry * uy * cosP).toFloat()
            sink.cubicTo(
                px(cA - k * sA, sA + k * cA), py(cA - k * sA, sA + k * cA),
                px(cB + k * sB, sB - k * cB), py(cB + k * sB, sB - k * cB),
                px(cB, sB), py(cB, sB),
            )
            a = b
        }
    }

    private class Tokens(val s: String) {
        var i = 0
        fun done() = i >= s.length
        fun skip() { while (i < s.length && (s[i].isWhitespace() || s[i] == ',')) i++ }
        fun peekCommand(): Boolean { skip(); return i < s.length && s[i].isLetter() && s[i] != 'e' && s[i] != 'E' }
        fun command(): Char = s[i++]
        fun flag(): Boolean { skip(); val c = s[i++]; return c == '1' }
        fun num(): Float {
            skip()
            val start = i
            if (i < s.length && (s[i] == '-' || s[i] == '+')) i++
            var dot = false
            while (i < s.length) {
                val c = s[i]
                if (c.isDigit()) i++
                else if (c == '.' && !dot) { dot = true; i++ }
                else if ((c == 'e' || c == 'E') && i + 1 < s.length) { i++; if (s[i] == '-' || s[i] == '+') i++ }
                else break
            }
            if (start == i) throw IllegalArgumentException("number expected at $i in path")
            return s.substring(start, i).toFloat()
        }
    }
}

internal fun parseCssHexColorOrNull(raw: String?): Int? {
    if (raw.isNullOrBlank()) return null
    val s = raw.trim()
    if (!s.startsWith('#')) return null
    fun hex(c: Char): Int = when (c) {
        in '0'..'9' -> c - '0'
        in 'a'..'f' -> c - 'a' + 10
        in 'A'..'F' -> c - 'A' + 10
        else -> -1
    }
    return when (s.length) {
        4 -> {
            val r = hex(s[1]); val g = hex(s[2]); val b = hex(s[3])
            if (r < 0 || g < 0 || b < 0) null
            else (0xFF shl 24) or (((r shl 4) or r) shl 16) or (((g shl 4) or g) shl 8) or ((b shl 4) or b)
        }
        7 -> {
            var rgb = 0
            for (i in 1..6) { val d = hex(s[i]); if (d < 0) return null; rgb = (rgb shl 4) or d }
            (0xFF shl 24) or rgb
        }
        9 -> {
            var argb = 0
            for (i in 1..8) { val d = hex(s[i]); if (d < 0) return null; argb = (argb shl 4) or d }
            argb
        }
        else -> null
    }
}

internal data class HeaderActionSpec(
    val id: String, val title: String, val systemImage: String, val label: String,
    val badge: String?, val disabled: Boolean, val effectiveTint: Int,
)

internal fun parseHeaderActionSpec(
    item: JSONObject, defaultTint: Int, colorParser: (String?) -> Int? = ::parseCssHexColorOrNull,
): HeaderActionSpec {
    val id = item.optString("id", "")
    val title = item.optString("title", item.optString("label", ""))
    val systemImage = item.optString("systemImage", item.optString("icon", ""))
    val badge = item.optString("badge", "").takeIf { it.isNotEmpty() && it != "null" }
    val disabled = item.optBoolean("disabled", false)
    val itemColor = colorParser(item.optString("tintColor", "")) ?: defaultTint
    val effectiveTint = if (disabled) (itemColor and 0x00FFFFFF) or (0x61 shl 24) else itemColor
    val label = title.ifEmpty { id.ifEmpty { systemImage } }
    return HeaderActionSpec(id, title, systemImage, label, badge, disabled, effectiveTint)
}

internal data class HeaderBarDisplayState(
    val showHostBar: Boolean, val needHide: Boolean,
    val effectiveTitle: String, val effectiveSubtitle: String?, val itemsKey: String,
)

internal fun computeHeaderBarState(
    present: Boolean, hidden: Boolean, transparent: Boolean,
    titleText: String, subtitleText: String?, hostTitle: CharSequence?,
    tintColorStr: String?, leftItems: JSONArray?, rightItems: JSONArray?,
): HeaderBarDisplayState = HeaderBarDisplayState(
    showHostBar = present && !hidden && !transparent,
    needHide = present && (hidden || transparent),
    effectiveTitle = titleText.ifEmpty { hostTitle?.toString() ?: "" },
    effectiveSubtitle = subtitleText?.takeIf { it.isNotEmpty() && it != "null" },
    itemsKey = "${tintColorStr.orEmpty()}|${leftItems?.toString().orEmpty()}|${rightItems?.toString().orEmpty()}",
)
