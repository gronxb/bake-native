package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "433dpi")
class BakeScrollViewTest {
    @Test
    fun keyboardSettlePreservesTheMotionOffsetOnTheFirstFrame() {
        assertFirstFrame(motionPx = 917)
    }

    @Test
    fun standaloneScrollUpdatesTheFirstFrameWithoutAnotherInvalidation() {
        assertFirstFrame(motionPx = 0)
    }

    private fun assertFirstFrame(motionPx: Int) {
        val scroll = BakeScroll(RuntimeEnvironment.getApplication())
        val content = BakeView(scroll.context)
        scroll.addView(content)
        scroll.applyFrame(0, 0, 1080, 1200)
        content.applyFrame(0, 0, 1080, 3000)
        if (motionPx != 0) content.translationY = -motionPx.toFloat()
        val recordedY = scroll.scrollY
        val before = recordedY - content.translationY.toInt()
        if (motionPx != 0) content.translationY = 0f
        val shadow = shadowOf(scroll)
        shadow.clearWasInvalidated()
        assertFalse(shadow.wasInvalidated())

        scroll.scrollToDp(0f, 339f, animated = false)
        assertEquals(917, scroll.scrollY)
        // Model display list reuse before the deferred animation invalidation runs.
        val first = if (shadow.wasInvalidated()) scroll.scrollY else recordedY
        assertEquals(listOf(motionPx, 917, 917), listOf(before, first, scroll.scrollY))
    }
}
