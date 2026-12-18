package com.bakenative

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Pure border-box tile placement for CSS `mask-image` (zero Android View/Canvas dependency). */
internal data class MaskTileLayout(
    val drawW: Float,
    val drawH: Float,
    val scaleX: Float,
    val scaleY: Float,
    val originX: Float,
    val originY: Float,
    val colStart: Int,
    val colEnd: Int,
    val rowStart: Int,
    val rowEnd: Int,
)

/**
 * Pure CSS Masking Level 1 tile layout over the border box `(boxW, boxH)` (default `mask-origin: border-box`).
 */
internal fun computeMaskLayout(
    boxW: Float,
    boxH: Float,
    bitmapW: Int,
    bitmapH: Int,
    naturalWDp: Float,
    naturalHDp: Float,
    density: Float,
    sizeMode: Int,
    repeatMode: Int,
    widthAuto: Boolean,
    heightAuto: Boolean,
    widthPct: Float,
    widthPx: Float,
    heightPct: Float,
    heightPx: Float,
    posXPct: Float,
    posXPx: Float,
    posYPct: Float,
    posYPx: Float,
): MaskTileLayout? {
    if (boxW <= 0f || boxH <= 0f || bitmapW <= 0 || bitmapH <= 0) return null
    val d = if (density > 0f && density.isFinite()) density else 1f
    val natW = (if (naturalWDp > 0f) naturalWDp * d else bitmapW.toFloat()).coerceAtLeast(1f)
    val natH = (if (naturalHDp > 0f) naturalHDp * d else bitmapH.toFloat()).coerceAtLeast(1f)

    val drawW: Float
    val drawH: Float
    when (sizeMode) {
        1 -> { // cover
            val s = max(boxW / natW, boxH / natH)
            drawW = natW * s
            drawH = natH * s
        }
        2 -> { // contain
            val s = min(boxW / natW, boxH / natH)
            drawW = natW * s
            drawH = natH * s
        }
        else -> { // explicit
            val tw = if (!widthAuto) boxW * widthPct + widthPx * d else null
            val th = if (!heightAuto) boxH * heightPct + heightPx * d else null
            when {
                tw != null && th != null -> {
                    drawW = tw
                    drawH = th
                }
                tw != null -> {
                    drawW = tw
                    drawH = tw * (natH / natW)
                }
                th != null -> {
                    drawW = th * (natW / natH)
                    drawH = th
                }
                else -> {
                    drawW = natW
                    drawH = natH
                }
            }
        }
    }
    if (drawW < 0.5f || drawH < 0.5f || !drawW.isFinite() || !drawH.isFinite()) return null

    val originX = (boxW - drawW) * posXPct + posXPx * d
    val originY = (boxH - drawH) * posYPct + posYPx * d
    val repX = (repeatMode and 1) != 0
    val repY = (repeatMode and 2) != 0

    val colStart = if (repX) floor((-originX) / drawW).toInt() else 0
    val colEnd = if (repX) min(floor((boxW - 0.001f - originX) / drawW).toInt(), colStart + 256) else 0
    val rowStart = if (repY) floor((-originY) / drawH).toInt() else 0
    val rowEnd = if (repY) min(floor((boxH - 0.001f - originY) / drawH).toInt(), rowStart + 256) else 0
    if (colStart > colEnd || rowStart > rowEnd) return null

    return MaskTileLayout(
        drawW = drawW,
        drawH = drawH,
        scaleX = drawW / bitmapW.toFloat(),
        scaleY = drawH / bitmapH.toFloat(),
        originX = originX,
        originY = originY,
        colStart = colStart,
        colEnd = colEnd,
        rowStart = rowStart,
        rowEnd = rowEnd,
    )
}

/** Computes the 0..255 CSS Masking Level 1 luminance mask alpha for an un-premultiplied ARGB pixel. */
internal fun luminanceAlphaOfArgb(argb: Int): Int {
    val a = (argb ushr 24) and 0xFF
    if (a == 0) return 0
    val r = (argb ushr 16) and 0xFF
    val g = (argb ushr 8) and 0xFF
    val b = argb and 0xFF
    val lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) * a / 255.0
    return lum.roundToInt().coerceIn(0, 255)
}

/** Converts un-premultiplied ARGB_8888 pixels in-place so their alpha channel holds CSS luminance. */
internal fun convertArgbPixelsLuminanceToAlpha(pixels: IntArray) {
    for (i in pixels.indices) {
        val alpha = luminanceAlphaOfArgb(pixels[i])
        pixels[i] = if (alpha == 0) 0 else (alpha shl 24) or 0x00FFFFFF
    }
}

/** Converts straight RGBA8 bytes into ARGB_8888 mask pixels (alpha or luminance mode). */
internal fun straightRgbaToMaskArgb(rgba: ByteArray, pixelCount: Int, useLuminance: Boolean): IntArray {
    val out = IntArray(pixelCount)
    for (i in 0 until pixelCount) {
        val off = i * 4
        val r = rgba[off].toInt() and 0xFF
        val g = rgba[off + 1].toInt() and 0xFF
        val b = rgba[off + 2].toInt() and 0xFF
        val a = rgba[off + 3].toInt() and 0xFF
        val maskA = if (useLuminance) {
            if (a == 0) 0 else ((0.2126 * r + 0.7152 * g + 0.0722 * b) * a / 255.0).roundToInt().coerceIn(0, 255)
        } else {
            a
        }
        out[i] = if (maskA == 0) 0 else (maskA shl 24) or 0x00FFFFFF
    }
    return out
}
