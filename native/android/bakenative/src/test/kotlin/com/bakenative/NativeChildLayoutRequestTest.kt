package com.bakenative

import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * `requestLayout()` goes up only while the parent has no request pending. A view on the way that keeps
 * its request after everything came to rest stops every later one of a native view inside it.
 *
 * The root has a fixed size and is smaller than the window. "Waits" is a load with 0 x 0.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithViews::class],
    instrumentedPackages = ["com.bakenative"],
)
class NativeChildLayoutRequestTest : NativeChildTest() {
    /** The views from the widget's child up to the window that hold a request. */
    private fun assertReachesTheWindow(which: String) {
        val kept = generateSequence<View>(widget.child) { it.parent as? View }
            .filter { it.isLayoutRequested }.map { it.javaClass.simpleName }.toList()
        assertEquals("$which: views that hold a request while the window rests", emptyList<String>(), kept)
        widget.grow(widget.childHeight + 40)
        assertTrue("$which: the window has the request", activity.window.decorView.isLayoutRequested)
        rest()
    }

    private fun assertIsMeasuredAndLaidOut() {
        widget.measures = 0
        widget.layouts = 0
        widget.grow(80)
        rest()
        val seen = "measures ${widget.measures > 0}, layouts ${widget.layouts > 0}, height ${widget.child.height}"
        assertEquals("measures true, layouts true, height 80", seen)
    }

    @Test
    fun theFirstRequestReachesTheWindowAfterALoadThatWaits() {
        show(0f, 0f)
        assertReachesTheWindow("first")
    }

    @Test
    fun theFirstRequestReachesTheWindowAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertReachesTheWindow("first")
    }

    @Test
    fun theSecondRequestReachesTheWindowAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertReachesTheWindow("first")
        assertReachesTheWindow("second")
    }

    @Test
    fun theViewIsMeasuredAndLaidOutAfterALoadThatWaits() {
        show(0f, 0f)
        assertIsMeasuredAndLaidOut()
    }

    @Test
    fun theViewIsMeasuredAndLaidOutAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertIsMeasuredAndLaidOut()
    }
}
