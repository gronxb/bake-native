package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.cos
import kotlin.math.sin

class BakeTransformMathTest {

    @Test
    fun stickyConstraintFixedTracksScrollDirectly() {
        val fixed = BakeStickyConstraint(
            edgeMask = 16,
            insetTop = 10f, insetRight = 0f, insetBottom = 0f, insetLeft = 0f,
            flowX = 0f, flowY = 0f, flowW = 100f, flowH = 50f,
            limitX = 0f, limitY = 0f, limitW = 400f, limitH = 1000f,
        )
        assertEquals(25f to 140f, fixed.offsetForScroll(25f, 140f, 360f, 640f))
    }

    @Test
    fun stickyConstraintTopAndBottomClampWithinLimit() {
        val topSticky = BakeStickyConstraint(
            edgeMask = 1,
            insetTop = 20f, insetRight = 0f, insetBottom = 0f, insetLeft = 0f,
            flowX = 0f, flowY = 100f, flowW = 300f, flowH = 40f,
            limitX = 0f, limitY = 100f, limitW = 300f, limitH = 500f,
        )
        // Before reaching sticky threshold: stays in flow (dy = 0)
        assertEquals(0f to 0f, topSticky.offsetForScroll(0f, 50f, 300f, 600f))
        // Stuck at scrollY + 20 = 220 -> dy = 120
        assertEquals(0f to 120f, topSticky.offsetForScroll(0f, 200f, 300f, 600f))
        // Clamped at limit bottom: maxY = 100 + 500 - 40 = 560 -> dy = 460
        assertEquals(0f to 460f, topSticky.offsetForScroll(0f, 800f, 300f, 600f))

        val bottomSticky = BakeStickyConstraint(
            edgeMask = 4,
            insetTop = 0f, insetRight = 0f, insetBottom = 10f, insetLeft = 0f,
            flowX = 0f, flowY = 800f, flowW = 300f, flowH = 40f,
            limitX = 0f, limitY = 200f, limitW = 300f, limitH = 700f,
        )
        // desiredY = 0 + 600 - 10 - 40 = 550 -> dy = 550 - 800 = -250
        assertEquals(0f to -250f, bottomSticky.offsetForScroll(0f, 0f, 300f, 600f))
        // Past flowY -> dy = 0
        assertEquals(0f to 0f, bottomSticky.offsetForScroll(0f, 400f, 300f, 600f))
    }

    @Test
    fun stickyConstraintLeftAndRightClampWithinLimit() {
        val leftSticky = BakeStickyConstraint(
            edgeMask = 8,
            insetTop = 0f, insetRight = 0f, insetBottom = 0f, insetLeft = 16f,
            flowX = 50f, flowY = 0f, flowW = 60f, flowH = 40f,
            limitX = 50f, limitY = 0f, limitW = 400f, limitH = 40f,
        )
        assertEquals(66f to 0f, leftSticky.offsetForScroll(100f, 0f, 300f, 600f))
        assertEquals(340f to 0f, leftSticky.offsetForScroll(600f, 0f, 300f, 600f))

        val rightSticky = BakeStickyConstraint(
            edgeMask = 2,
            insetTop = 0f, insetRight = 10f, insetBottom = 0f, insetLeft = 0f,
            flowX = 500f, flowY = 0f, flowW = 60f, flowH = 40f,
            limitX = 100f, limitY = 0f, limitW = 500f, limitH = 40f,
        )
        // desiredX = 0 + 300 - 10 - 60 = 230 -> dx = -270
        assertEquals(-270f to 0f, rightSticky.offsetForScroll(0f, 0f, 300f, 600f))
    }

    @Test
    fun decomposeWithoutSkewKeepsScaleRotationAndMirror() {
        fun check(sx: Float, sy: Float, degrees: Float, a: Float, b: Float, c: Float, d: Float) {
            val out = BakeTransformMath.decomposeWithoutSkew(a, b, c, d)
            assertEquals(sx, out.sx, 1e-4f)
            assertEquals(sy, out.sy, 1e-4f)
            assertEquals(degrees, out.rotateDeg, 1e-3f)
        }
        val root2 = kotlin.math.sqrt(2f)
        // skewX(45deg), and the same after scale(2, 3).
        check(1f, root2, 0f, 1f, 0f, 1f, 1f)
        check(2f, 3f * root2, 0f, 2f, 0f, 3f, 3f)
        // skewY(45deg) turns the x axis.
        check(root2, 1f, 45f, 1f, 1f, 0f, 1f)
        // Mirrored: the smaller of a and d gets the minus.
        check(-1f, root2, 0f, -1f, 0f, 1f, 1f)
        check(1f, -root2, 0f, 1f, 0f, 1f, -1f)
        // A scale of zero is a number, not NaN.
        check(0f, 1f, 0f, 0f, 0f, 0f, 1f)
        check(0f, root2, 0f, 0f, 0f, 1f, 1f)
        check(1f, 0f, 0f, 1f, 0f, 0f, 0f)
        check(0f, 0f, 0f, 0f, 0f, 0f, 0f)
        // Without a skew it is the exact matrix, so nothing changes.
        for ((a, b, c, d) in listOf(listOf(0f, 2f, -3f, 0f), listOf(2f, 0f, 0f, -3f), listOf(-2f, 0f, 0f, 3f))) {
            val out = BakeTransformMath.decomposeWithoutSkew(a, b, c, d)
            val angle = Math.toRadians(out.rotateDeg.toDouble())
            assertEquals(a, (kotlin.math.cos(angle) * out.sx).toFloat(), 1e-4f)
            assertEquals(b, (kotlin.math.sin(angle) * out.sx).toFloat(), 1e-4f)
            assertEquals(c, (-kotlin.math.sin(angle) * out.sy).toFloat(), 1e-4f)
            assertEquals(d, (kotlin.math.cos(angle) * out.sy).toFloat(), 1e-4f)
        }
    }

    @Test
    fun decomposeOrthogonal2dHandlesIdentityScaleRotationReflectionAndShear() {
        assertEquals(BakeDecomposedTransform(1f, 1f, 0f), BakeTransformMath.decomposeOrthogonal2d(1f, 0f, 0f, 1f))

        val scaled = BakeTransformMath.decomposeOrthogonal2d(2f, 0f, 0f, 3f)
        assertNotNull(scaled)
        assertEquals(2f, scaled!!.sx, 1e-4f)
        assertEquals(3f, scaled.sy, 1e-4f)
        assertEquals(0f, scaled.rotateDeg, 1e-4f)

        val rad = Math.toRadians(45.0)
        val cosR = cos(rad).toFloat()
        val sinR = sin(rad).toFloat()
        val rotScaled = BakeTransformMath.decomposeOrthogonal2d(2f * cosR, 2f * sinR, -3f * sinR, 3f * cosR)
        assertNotNull(rotScaled)
        assertEquals(2f, rotScaled!!.sx, 1e-4f)
        assertEquals(3f, rotScaled.sy, 1e-4f)
        assertEquals(45f, rotScaled.rotateDeg, 1e-3f)

        // Reflection across X axis (det < 0)
        val flipped = BakeTransformMath.decomposeOrthogonal2d(1f, 0f, 0f, -2f)
        assertNotNull(flipped)
        assertEquals(1f, flipped!!.sx, 1e-4f)
        assertEquals(-2f, flipped.sy, 1e-4f)
        assertEquals(0f, flipped.rotateDeg, 1e-4f)

        // Degenerate zero X column
        val zeroX = BakeTransformMath.decomposeOrthogonal2d(0f, 0f, 0f, 2f)
        assertNotNull(zeroX)
        assertEquals(0f, zeroX!!.sx, 1e-4f)
        assertEquals(2f, zeroX.sy, 1e-4f)

        // Shear (non-orthogonal) -> must return null
        assertNull(BakeTransformMath.decomposeOrthogonal2d(1f, 0f, 0.5f, 1f))
        assertNull(BakeTransformMath.decomposeOrthogonal2d(1f, 0.4f, 0f, 1f))
    }

    @Test
    fun fillPivotMatrixValuesKeepsPivotFixedBeforeTranslation() {
        val vals = FloatArray(9)
        // Scale 2x, 3y around center of a 100x80 box, plus translation (10, -5)
        BakeTransformMath.fillPivotMatrixValues(
            out = vals,
            a = 2f, b = 0f, c = 0f, d = 3f,
            finalTx = 10f, finalTy = -5f,
            width = 100f, height = 80f,
            originXPct = 50f, originYPct = 50f,
        )
        // Applying matrix to pivot (50, 40) must yield (50 + 10, 40 - 5) = (60, 35)
        val outX = vals[0] * 50f + vals[1] * 40f + vals[2]
        val outY = vals[3] * 50f + vals[4] * 40f + vals[5]
        assertEquals(60f, outX, 1e-4f)
        assertEquals(35f, outY, 1e-4f)
        assertEquals(0f, vals[6], 0f)
        assertEquals(0f, vals[7], 0f)
        assertEquals(1f, vals[8], 0f)
    }

    @Test
    fun customViewTypeIdIsDeterministicAndInRange() {
        val cam = BakeTransformMath.customViewTypeId("CameraView")
        val web = BakeTransformMath.customViewTypeId("WebView")
        val custom = BakeTransformMath.customViewTypeId("MySparklineView")
        assertEquals(cam, BakeTransformMath.customViewTypeId("CameraView"))
        assertTrue(cam in 1000..60999)
        assertTrue(web in 1000..60999)
        assertTrue(custom in 1000..60999)
        assertNotEquals(cam, web)
        assertNotEquals(cam, custom)
        // Unit tests run in the module's directory, native/android/bakenative.
        val rows = File("../../../tests/fixtures/custom-view-type-ids.tsv").readLines()
        assertTrue(rows.size > 10)
        for (row in rows) {
            val (id, name) = row.split('\t')
            assertEquals(name, id.toInt(), BakeTransformMath.customViewTypeId(name))
        }
    }
}
