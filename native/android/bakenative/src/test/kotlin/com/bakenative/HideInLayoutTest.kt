package com.bakenative

import android.view.View
import android.widget.FrameLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The host hides or shows a card while it lays out, as a container that measures what fits does (#762). */
class HideInLayoutTest : StackTestBase() {
    private var whileMeasuring = false
    private val dispatcher = stage.activity.onBackPressedDispatcher

    private inner class Host : FrameLayout(stage.activity) {
        var inLayout: () -> Unit = {}
        var inMeasure: () -> Unit = {}

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val action = inMeasure
            inMeasure = {}
            action()
            super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        }

        override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
            val action = inLayout
            inLayout = {}
            action()
            super.onLayout(changed, left, top, right, bottom)
        }
    }

    private fun host(screen: Screen): Host = Host().also { host ->
        host.addView(screen.root, FrameLayout.LayoutParams(320, 470).apply { topMargin = 20 })
        stage.window.addView(host, FrameLayout.LayoutParams(340, 500).apply { topMargin = 56 })
        frames(100)
    }

    private fun Host.layoutWith(action: () -> Unit) {
        var ran = false
        val once = {
            action()
            ran = true
        }
        if (whileMeasuring) inMeasure = once else inLayout = once
        requestLayout()
        frames(16)
        assertTrue("SETUP: the host was not laid out", ran)
    }

    @Test
    fun aRootThatIsHiddenAndShownInTheLayout() = checkHiddenAndShown()

    @Test
    fun aRootThatIsHiddenAndShownInTheMeasure() {
        whileMeasuring = true
        checkHiddenAndShown()
    }

    private fun checkHiddenAndShown() {
        for (visibility in listOf(View.GONE, View.INVISIBLE)) {
            val screen = Screen()
            val host = host(screen)
            screen.pushed("a").pushed("b")
            host.layoutWith { screen.root.visibility = visibility }
            assertTrue("hidden as $visibility, it takes Back", !dispatcher.hasEnabledCallbacks())
            host.layoutWith { screen.root.visibility = View.VISIBLE }
            assertTrue("shown again, it takes no Back", dispatcher.hasEnabledCallbacks())
            frames(100)
            assertTrue("a layout was lost", !screen.root.isLayoutRequested && !host.isLayoutRequested)
            back()
            assertEquals("popped", listOf("b"), screen.popped.toList())
            assertTrue("the page below is not shown", screen.shows("a"))
            stage.window.removeView(host)
        }
    }

    /** The pushed page waits for its first frame, so its transaction is not finished. */
    @Test
    fun aRootThatIsHiddenInTheLayoutWhileAPageEnters() = checkHiddenWhileAPageEnters()

    @Test
    fun aRootThatIsHiddenInTheMeasureWhileAPageEnters() {
        whileMeasuring = true
        checkHiddenWhileAPageEnters()
    }

    private fun checkHiddenWhileAPageEnters() {
        val screen = Screen()
        val host = host(screen)
        screen.pushed("a")
        screen.startPush("b")
        host.layoutWith { screen.root.visibility = View.GONE }
        assertTrue("hidden, it takes Back", !dispatcher.hasEnabledCallbacks())
        frames(4000)
        host.layoutWith { screen.root.visibility = View.VISIBLE }
        frames(1000)
        assertEquals("pages", 2, screen.pageCount)
        back()
        assertEquals("popped", listOf("b"), screen.popped.toList())
    }
}
