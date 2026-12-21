package com.bakenative

import kotlin.math.max
import kotlin.math.min

internal enum class BakeImageScaleMode {
    CENTER_CROP,
    FIT_XY,
    MATRIX,
}

internal data class BakeImageTransform(
    val scaleX: Float,
    val scaleY: Float,
    val tx: Float,
    val ty: Float,
)

/**
 * Pure object-fit / object-position transform math, cache keys, and bundled asset path candidates.
 */
internal object BakeImageLayoutMath {
    // Bitmap coordinates start inside both border and padding, unlike the padding-box clip.
    fun contentRadii(outer: FloatArray, left: Float, top: Float, right: Float, bottom: Float, out: FloatArray) {
        for (i in 0..7 step 2) {
            out[i] = max(0f, outer[i] - if (i == 0 || i == 6) left else right)
            out[i + 1] = max(0f, outer[i + 1] - if (i < 4) top else bottom)
        }
    }

    fun selectScaleMode(
        hasPendingSvg: Boolean,
        objectFit: Int,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        insetTopPx: Float,
        insetRightPx: Float,
        insetBottomPx: Float,
        insetLeftPx: Float,
    ): BakeImageScaleMode {
        val zeroInsets = insetTopPx == 0f && insetRightPx == 0f && insetBottomPx == 0f && insetLeftPx == 0f
        if (!hasPendingSvg && zeroInsets) {
            return when {
                objectFit == 0 && posXPct == 0.5f && posYPct == 0.5f && posXPx == 0f && posYPx == 0f ->
                    BakeImageScaleMode.CENTER_CROP
                objectFit == 2 -> BakeImageScaleMode.FIT_XY
                else -> BakeImageScaleMode.MATRIX
            }
        }
        return BakeImageScaleMode.MATRIX
    }

    fun computeObjectFitDrawnSize(
        objectFit: Int,
        contentW: Float,
        contentH: Float,
        refNatWDp: Float,
        refNatHDp: Float,
        density: Float,
    ): Pair<Float, Float> {
        val cw = contentW.coerceAtLeast(1f)
        val ch = contentH.coerceAtLeast(1f)
        val natPxW = max(1f, refNatWDp * density)
        val natPxH = max(1f, refNatHDp * density)
        return when (objectFit) {
            1 -> { // contain
                val s = min(cw / natPxW, ch / natPxH)
                (natPxW * s) to (natPxH * s)
            }
            2 -> cw to ch // fill
            3 -> natPxW to natPxH // none
            4 -> { // scale-down
                val s = min(1f, min(cw / natPxW, ch / natPxH))
                (natPxW * s) to (natPxH * s)
            }
            else -> { // cover (0)
                val s = max(cw / natPxW, ch / natPxH)
                (natPxW * s) to (natPxH * s)
            }
        }
    }

    fun computeObjectFitTransform(
        objectFit: Int,
        viewW: Float,
        viewH: Float,
        bmpW: Float,
        bmpH: Float,
        natWDp: Float,
        natHDp: Float,
        posXPct: Float,
        posXPx: Float,
        posYPct: Float,
        posYPx: Float,
        insetTopPx: Float,
        insetRightPx: Float,
        insetBottomPx: Float,
        insetLeftPx: Float,
        density: Float,
    ): BakeImageTransform? {
        if (bmpW <= 0f || bmpH <= 0f) return null
        val cw = (viewW - insetLeftPx - insetRightPx).coerceAtLeast(0f)
        val ch = (viewH - insetTopPx - insetBottomPx).coerceAtLeast(0f)
        if (cw <= 0f || ch <= 0f) return null
        val refW = if (natWDp > 0f) natWDp else bmpW
        val refH = if (natHDp > 0f) natHDp else bmpH
        val (drawW, drawH) = computeObjectFitDrawnSize(objectFit, cw, ch, refW, refH, density)
        val dx = insetLeftPx + (cw - drawW) * posXPct + posXPx * density
        val dy = insetTopPx + (ch - drawH) * posYPct + posYPx * density
        return BakeImageTransform(drawW / bmpW, drawH / bmpH, dx, dy)
    }

    fun imageCacheKey(bundleAssetPrefix: String?, bundleDirPath: String?, src: String): String =
        "${bundleAssetPrefix.orEmpty()}|${bundleDirPath.orEmpty()}|$src"

    fun bundledFileCandidates(relPath: String): List<String> = if (relPath.startsWith("assets/")) {
        listOf(relPath)
    } else {
        listOf("assets/$relPath", relPath)
    }

    fun bundledAssetCandidates(relPath: String, bundleAssetPrefix: String?): List<String> {
        val prefix = bundleAssetPrefix?.trimEnd('/')
        val candidates = ArrayList<String>(4)
        if (!prefix.isNullOrEmpty()) {
            if (!relPath.startsWith("assets/")) {
                candidates.add("$prefix/assets/$relPath")
            }
            candidates.add("$prefix/$relPath")
        }
        if (!relPath.startsWith("assets/")) {
            candidates.add("assets/$relPath")
        }
        candidates.add(relPath)
        return candidates
    }
}
