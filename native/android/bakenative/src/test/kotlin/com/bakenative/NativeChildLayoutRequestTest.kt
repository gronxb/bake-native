package com.bakenative

import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A layout request of a native view is answered with one layout of that view, however the root was
 * loaded, and the window is not laid out for it. No view on the way keeps a request at rest: it would
 * stop the later ones of a view that asks in the usual way.
 *
 * The root has a fixed size and is smaller than the window. "Waits" is a load with 0 x 0.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xhdpi",
    shadows = [ShadowRootWithViews::class],
    instrumentedPackages = ["com.bakenative"],
)
class NativeChildLayoutRequestTest : NativeChildTest() {
    private fun assertIsAnswered(which: String) {
        val kept = generateSequence<View>(widget.child) { it.parent as? View }
            .filter { it.isLayoutRequested }.map { it.javaClass.simpleName }.toList()
        assertEquals("$which: views that hold a request while the window rests", emptyList<String>(), kept)
        val height = widget.childHeight + 40
        widget.startCounting()
        widget.grow(height)
        assertFalse("$which: the window has the request", activity.window.decorView.isLayoutRequested)
        rest()
        assertEquals(which, "400 x 200, child $height, measures 1, layouts 1", widget.seen())
    }

    @Test
    fun requestsAreAnsweredAfterALoadThatWaits() {
        show(0f, 0f)
        assertIsAnswered("first")
        assertIsAnswered("second")
    }

    @Test
    fun requestsAreAnsweredAfterALoadOfAKnownSize() {
        show(210f, 130f)
        assertIsAnswered("first")
        assertIsAnswered("second")
    }
}
