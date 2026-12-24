package com.bakenative

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Sticky or fixed positioning constraint emitted by `bake-core` for zero-relayout scroll tracking.
 */
data class BakeStickyConstraint(
    val edgeMask: Int,
    val insetTop: Float,
    val insetRight: Float,
    val insetBottom: Float,
    val insetLeft: Float,
    val flowX: Float,
    val flowY: Float,
    val flowW: Float,
    val flowH: Float,
    val limitX: Float,
    val limitY: Float,
    val limitW: Float,
    val limitH: Float,
) {
    fun offsetForScroll(scrollX: Float, scrollY: Float, vpW: Float, vpH: Float): Pair<Float, Float> {
        if ((edgeMask and 16) != 0) {
            return scrollX to scrollY
        }
        var dx = 0f
        var dy = 0f
        if ((edgeMask and 1) != 0) {
            val desiredY = scrollY + insetTop
            val maxY = max(limitY + limitH - flowH, flowY)
            val clamped = desiredY.coerceIn(flowY, maxY)
            dy = clamped - flowY
        } else if ((edgeMask and 4) != 0) {
            val desiredY = scrollY + vpH - insetBottom - flowH
            val minY = min(limitY, flowY)
            val clamped = desiredY.coerceIn(minY, flowY)
            dy = clamped - flowY
        }
        if ((edgeMask and 8) != 0) {
            val desiredX = scrollX + insetLeft
            val maxX = max(limitX + limitW - flowW, flowX)
            val clamped = desiredX.coerceIn(flowX, maxX)
            dx = clamped - flowX
        } else if ((edgeMask and 2) != 0) {
            val desiredX = scrollX + vpW - insetRight - flowW
            val minX = min(limitX, flowX)
            val clamped = desiredX.coerceIn(minX, flowX)
            dx = clamped - flowX
        }
        return dx to dy
    }
}

/**
 * The scale and rotation of a linear 2x2 CSS transform matrix without its skew.
 */
internal data class BakeDecomposedTransform(
    val sx: Float,
    val sy: Float,
    val rotateDeg: Float,
)

/**
 * Pure math helpers for 2D affine transform decomposition, pivot-compensated 3x3 matrices,
 * and deterministic FNV-1a custom view type IDs.
 */
internal object BakeTransformMath {
    /**
     * Decomposes the linear 2x2 part `(a, b, c, d)` of a CSS `matrix(a, b, c, d, tx, ty)` into
     * `(sx, sy, rotateDeg)` and writes them to [out] when the matrix is orthogonal (no skew/shear). Returns
     * `false` when an explicit 3x3 animation matrix is required. A transform animation calls this in each
     * frame, so it allocates nothing.
     */
    fun decomposeOrthogonal2d(out: FloatArray, a: Float, b: Float, c: Float, d: Float): Boolean {
        if (a == 1f && b == 0f && c == 0f && d == 1f) {
            out[0] = 1f
            out[1] = 1f
            out[2] = 0f
            return true
        }
        val sx = hypot(a.toDouble(), b.toDouble()).toFloat()
        val det = a * d - b * c
        val syMag = hypot(c.toDouble(), d.toDouble()).toFloat()
        val sy = if (sx > 1e-6f) {
            if (det < 0f) -syMag else syMag
        } else {
            d
        }
        val tol = 1e-5f * max(1f, max(sx, syMag))
        val orthogonal = if (sx > 1e-6f) {
            val cosR = a / sx
            val sinR = b / sx
            abs(-sy * sinR - c) <= tol && abs(sy * cosR - d) <= tol
        } else {
            abs(c) <= tol
        }
        if (!orthogonal) return false
        out[0] = sx
        out[1] = sy
        out[2] = if (sx > 1e-6f) {
            Math.toDegrees(atan2(b.toDouble(), a.toDouble())).toFloat()
        } else {
            0f
        }
        return true
    }

    /**
     * The scale and rotation of `(a, b, c, d)` without its skew: the decomposition of a 2D matrix from
     * CSS Transforms 1. A mirrored matrix has one negative scale, and a zero scale gives no rotation.
     */
    fun decomposeWithoutSkew(a: Float, b: Float, c: Float, d: Float): BakeDecomposedTransform {
        var sx = hypot(a, b)
        var sy = hypot(c, d)
        if (a * d - b * c < 0f) if (a < d) sx = -sx else sy = -sy
        val degrees = if (sx == 0f) 0.0 else Math.toDegrees(atan2((b / sx).toDouble(), (a / sx).toDouble()))
        return BakeDecomposedTransform(sx, sy, degrees.toFloat())
    }

    /**
     * Populates a 9-element row-major 3x3 matrix array applying `(a, b, c, d)` around
     * `(width * originXPct / 100, height * originYPct / 100)` followed by `(finalTx, finalTy)`.
     */
    fun fillPivotMatrixValues(
        out: FloatArray,
        a: Float,
        b: Float,
        c: Float,
        d: Float,
        finalTx: Float,
        finalTy: Float,
        width: Float,
        height: Float,
        originXPct: Float,
        originYPct: Float,
    ) {
        val px = width * (originXPct / 100f)
        val py = height * (originYPct / 100f)
        out[0] = a
        out[1] = c
        out[2] = finalTx + px - a * px - c * py
        out[3] = b
        out[4] = d
        out[5] = finalTy + py - b * px - d * py
        out[6] = 0f
        out[7] = 0f
        out[8] = 1f
    }

    /**
     * Deterministic CustomView type ID from a view name (FNV-1a 32-bit over UTF-8 bytes,
     * mapped into `[1000, 60999]`). Matches `customViewTypeId(name)` in JS, Swift, and Rust.
     */
    fun customViewTypeId(name: String): Int {
        var h = 0x811c9dc5.toInt()
        for (b in name.toByteArray(Charsets.UTF_8)) {
            h = (h xor (b.toInt() and 0xFF)) * 0x01000193
        }
        val unsigned = h.toLong() and 0xFFFF_FFFFL
        return 1000 + (unsigned % 60000L).toInt()
    }
}
