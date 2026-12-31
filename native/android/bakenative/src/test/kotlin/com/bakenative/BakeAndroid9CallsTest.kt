package com.bakenative

import android.app.Activity
import android.os.Build
import android.text.TextPaint
import android.view.View
import android.widget.FrameLayout
import androidx.transition.Fade
import androidx.transition.Transition
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLog

/** Each call with the method present, and with the failure a device without it gives. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeAndroid9CallsTest {
    private val calls = BakeAndroid9Calls
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()

    @After
    fun restore() {
        for (method in listOf(
            calls.setAnimationMatrix, calls.setTransitionAlpha, calls.getTransitionAlpha, calls.getTextRunAdvances,
        )) method.simulateMissing = false
    }

    private fun errors(name: String) =
        ShadowLog.getLogsForTag("BakeNative").count { it.msg.contains(name) }

    @Test
    fun aMissingMethodIsTriedOnceAndLoggedOnce() {
        val method = BakeAndroid9Calls.Method("Test.method")
        var tries = 0
        repeat(3) {
            assertEquals("fallback", method.callOr({ "fallback" }) { tries++; throw NoSuchMethodError() })
        }
        assertEquals(1, tries)
        assertEquals(1, errors("Test.method"))
    }

    @Test
    fun otherErrorsAreNotSwallowed() {
        val method = BakeAndroid9Calls.Method("Test.other")
        val error = runCatching { method.callOr({ 0 }) { throw IllegalStateException() } }.exceptionOrNull()
        assertTrue(error is IllegalStateException)
        assertFalse(method.missing)
    }

    @Test
    fun withoutTransitionAlphaTheViewAlphaIsUsedAndTheReadIsOne() {
        val box = BakeView(activity)
        box.transitionAlpha = 0.5f
        assertEquals(0.5f, calls.transitionAlpha(box), 0f)
        assertEquals(1f, box.alpha, 0f)
        box.transitionAlpha = 1f

        calls.setTransitionAlpha.simulateMissing = true
        calls.getTransitionAlpha.simulateMissing = true
        box.transitionAlpha = 0.5f
        assertEquals(1f, calls.transitionAlpha(box), 0f)
        assertEquals(0.5f, box.alpha, 0f)
        assertEquals(1, errors("setTransitionAlpha"))
        assertEquals(1, errors("getTransitionAlpha"))
    }

    /** With the method and without it: a source with `opacity: 0.5` is hidden and comes back at 0.5. */
    @Test
    fun aSharedElementSourceGetsItsOwnOpacityBack() {
        for (missing in listOf(false, true)) for (source in listOf(BakeView(activity), View(activity))) {
            calls.setTransitionAlpha.simulateMissing = missing
            source.alpha = 0.5f
            val end = ArrayList<Transition.TransitionListener>()
            val transition = object : Fade() {
                override fun addListener(listener: Transition.TransitionListener): Transition = apply { end.add(listener) }
            }
            transition.restoresSourceWhenDone(source)
            // What AndroidX does while the copy moves, and at the end of its own part.
            for (alpha in listOf(0f, 1f)) {
                if (missing) source.alpha = alpha else source.transitionAlpha = alpha
            }
            end.single().onTransitionEnd(transition)
            assertEquals("missing=$missing", 0.5f, source.alpha, 0f)
            calls.setTransitionAlpha.simulateMissing = false
            assertEquals(1f, source.transitionAlpha, 0f)
        }
    }

    @Test
    fun withoutTheMatrixOnlyTheSkewIsLostAndTouchAgrees() {
        val root = FrameLayout(activity)
        val child = BakeView(activity)
        root.addView(child)
        root.layout(0, 0, 400, 400)
        child.layout(40, 60, 140, 160)
        child.alpha = 0.5f

        // The element's own transform: scale(2, 1), moved by (5, 6), around its centre.
        fun own() = BakeStickyHelper.applyBaseTransform(child, 5f, 6f, 2f, 1f, 0f, 50f, 50f)
        fun properties() = listOf(
            child.translationX, child.translationY, child.scaleX, child.scaleY, child.rotation, child.pivotX, child.pivotY, child.alpha,
        )
        own()
        val before = properties()

        calls.setAnimationMatrix.simulateMissing = true
        repeat(3) { BakeStickyHelper.applyBaseTransformMatrix(child, 2f, 0f, 1f, 1f, 30f, 20f, 0f, 0f) }
        assertNull(BakeStickyHelper.animationMatrix(child))
        val height = kotlin.math.sqrt(2f)
        assertArrayEquals(floatArrayOf(30f, 20f, 2f, height, 0f, 0f, 0f, 0.5f), properties().toFloatArray(), 0.001f)
        val mapped = FloatArray(2)
        assertTrue(mapViewPointToAncestorPxInto(child, root, 10f, 10f, mapped))
        assertArrayEquals(floatArrayOf(40f + 30f + 20f, 60f + 20f + 10f * height), mapped, 0.01f)
        val local = FloatArray(2)
        assertTrue(transformPointToChildLocal(root, child, mapped[0], mapped[1], local))
        assertArrayEquals(floatArrayOf(10f, 10f), local, 0.01f)
        assertEquals(1, errors("setAnimationMatrix"))

        own()
        assertEquals(before, properties())
    }

    @Test
    @Config(sdk = [28, 29, 34])
    fun publicTextWidthsEqualTheRunAdvances() {
        val hebrew = "\u05e9\u05dc\u05d5\u05dd"
        val arabic = "\u0627\u0644\u0633\u0644\u0627\u0645"
        val family = "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67"
        val texts = listOf(
            "", "A", "AV office affluent", "1,234.50", hebrew, arabic, "A $hebrew B", "$arabic 12 x",
            "a${family}b", "e\u0301a\u0308", "(x) [$hebrew]",
        )
        for (text in texts) for (rtl in listOf(false, true)) for (spacing in listOf(0f, 0.1f)) {
            val paint = TextPaint().apply { textSize = 31f; letterSpacing = spacing }
            // The run is inside other text, whose places must stay untouched.
            val chars = "xx${text}yy".toCharArray()
            val end = 2 + text.length
            val expected = FloatArray(chars.size) { -1f }
            if (text.isNotEmpty()) {
                paint.getTextRunAdvances(chars, 2, text.length, 2, text.length, rtl, expected, 2)
            }
            val public = FloatArray(chars.size) { -1f }
            calls.publicTextRunAdvances(paint, chars, 2, end, rtl, public)
            val name = "${Build.VERSION.SDK_INT} '$text' rtl=$rtl spacing=$spacing"
            assertArrayEquals(name, expected, public, 0.001f)
        }
    }

    @Test
    fun withoutRunAdvancesTheTextStillHasItsWidths() {
        val paint = TextPaint().apply { textSize = 31f }
        val chars = "Office".toCharArray()
        val direct = FloatArray(chars.size)
        calls.textRunAdvances(paint, chars, 0, chars.size, false, direct)
        assertTrue(direct.sum() > 0f)
        assertEquals(0, errors("getTextRunAdvances"))

        calls.getTextRunAdvances.simulateMissing = true
        val fallback = FloatArray(chars.size)
        calls.textRunAdvances(paint, chars, 0, chars.size, false, fallback)
        assertArrayEquals(direct, fallback, 0.001f)
        assertEquals(1, errors("getTextRunAdvances"))
    }

    @Test
    @Config(sdk = [29])
    fun fromAndroid10TheFallbackIsNeverUsed() {
        val box = BakeView(activity)
        calls.setAnimationMatrix.simulateMissing = true
        calls.setTransitionAlpha.simulateMissing = true
        calls.getTransitionAlpha.simulateMissing = true
        assertTrue(calls.setAnimationMatrix(box, android.graphics.Matrix().apply { setTranslate(3f, 0f) }))
        assertNotNull((box as View).animationMatrix)
        box.transitionAlpha = 0.5f
        assertEquals(0.5f, calls.transitionAlpha(box), 0f)
        assertEquals(1f, box.alpha, 0f)
    }
}
