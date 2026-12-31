package com.bakenative

import android.app.Activity
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLog
import kotlin.concurrent.thread

/** The red panel for an error that no code catches, in a root that is offset and smaller than the window. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w400dp-h800dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class UncaughtErrorPanelTest {
    private val controller = Robolectric.buildActivity(Activity::class.java).setup()
    private val activity = controller.get()
    private val page = FrameLayout(activity).also(activity::setContentView)
    private val opened = mutableListOf<BakeNativeRootView>()

    @After
    fun tearDown() {
        opened.forEach { it.destroy() }
        controller.pause().stop().destroy()
    }

    private fun card(debuggable: Boolean, shows: Boolean? = null): BakeNativeRootView {
        val info = activity.applicationInfo
        info.flags = if (debuggable) info.flags or ApplicationInfo.FLAG_DEBUGGABLE
        else info.flags and ApplicationInfo.FLAG_DEBUGGABLE.inv()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        opened += root
        if (shows != null) root.showsUncaughtErrors = shows
        page.setBackgroundColor(Color.BLUE)
        page.addView(root, FrameLayout.LayoutParams(300, 200).apply { leftMargin = 40; topMargin = 100 })
        rest()
        return root
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idle()

    private fun isRed(color: Int) = Color.red(color) > 150 && Color.green(color) < 60 && Color.blue(color) < 60

    private fun picture() = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888).also { page.draw(Canvas(it)) }

    private fun colorAt(x: Int, y: Int) = picture().getPixel(x, y)

    /** Left, top, right and bottom of the red in the whole window; null: there is none. */
    private fun red(): List<Int>? {
        val picture = picture()
        var box: MutableList<Int>? = null
        for (y in 0 until picture.height) for (x in 0 until picture.width) {
            if (!isRed(picture.getPixel(x, y))) continue
            val b = box ?: mutableListOf(x, y, x, y).also { box = it }
            b[0] = minOf(b[0], x); b[1] = minOf(b[1], y); b[2] = maxOf(b[2], x); b[3] = maxOf(b[3], y)
        }
        return box
    }

    @Test
    fun aDebuggableAppShowsTheErrorInsideItsRoot() {
        val root = card(debuggable = true)
        assertNull(red())
        root.host.logJs(2, "Uncaught Error: no Hermes here\n" + "    at f (app.hbc:1:42)\n".repeat(30))
        rest()
        val (left, top, right, bottom) = red()!!
        // The root is at 40, 100 and 300 x 200: the panel keeps 8 to its sides and ends in its upper half.
        assertEquals(listOf(48, 108, 331), listOf(left, top, right))
        assertTrue("bottom $bottom", bottom in 140..207)
    }

    @Test
    fun anAppThatIsNotDebuggableShowsNothingAndLogsAsBefore() {
        val root = card(debuggable = false)
        root.host.logJs(2, "Uncaught Error: a release")
        rest()
        assertNull(red())
        assertNull(root.uncaughtErrorPanel)
        assertEquals(listOf("[JS] Uncaught Error: a release"), ShadowLog.getLogs().map { it.msg }.filter { "a release" in it })
    }

    @Test
    fun theAppDecides() {
        val off = card(debuggable = true, shows = false)
        off.host.logJs(2, "Uncaught Error: x")
        rest()
        assertNull(red())
        page.removeView(off)
        val on = card(debuggable = false, shows = true)
        on.host.logJs(2, "Uncaught Error: x")
        rest()
        assertTrue(red() != null)
    }

    @Test
    fun aConsoleErrorOfTheAppIsNoUncaughtError() {
        val root = card(debuggable = true)
        root.host.logJs(2, "a request failed")
        root.host.logJs(1, "Uncaught Error: only a warning")
        rest()
        assertNull(root.uncaughtErrorPanel)
        assertNull(red())
    }

    @Test
    fun theAppHearsEachFullErrorWithOrWithoutThePanel() {
        for (shows in listOf(false, true)) {
            val root = card(debuggable = !shows, shows = shows)
            val heard = mutableListOf<String>()
            root.onUncaughtError = {
                assertSame(Looper.getMainLooper(), Looper.myLooper())
                heard += it
            }
            val first = "Uncaught Error: $shows " + "x".repeat(BakeUncaughtErrors.MAX_CHARS) + " end"
            val second = "Uncaught Error: next $shows"
            thread {
                root.host.logJs(2, "ordinary console error")
                root.host.logJs(1, "Uncaught Error: only a warning")
                root.host.logJs(2, first)
                root.host.logJs(2, second)
            }.join()
            rest()
            assertEquals(listOf(first, second), heard)
            val logs = ShadowLog.getLogs().map { it.msg }
            for (message in heard) assertEquals(1, logs.count { it == "[JS] $message" })
            val text = if (shows) first.take(BakeUncaughtErrors.MAX_CHARS) + "\n(+1 more)" else null
            assertEquals(text, root.uncaughtErrorPanel?.view?.text?.toString())
            page.removeView(root)
        }
    }

    @Test
    fun anErrorOfAnotherThreadIsShown() {
        val root = card(debuggable = true)
        thread { root.host.logJs(2, "Uncaught Error: of a worker") }.join()
        assertNull("nothing touches a view on that thread", root.uncaughtErrorPanel)
        rest()
        assertTrue(red() != null)
    }

    @Test
    fun anErrorInEveryFrameAddsNoViewAndNoLines() {
        val root = card(debuggable = true)
        val children = root.childCount
        root.host.logJs(2, "Uncaught Error: a")
        root.host.logJs(2, "Uncaught Error: b")
        rest()
        val view = root.uncaughtErrorPanel!!.view
        val bottom = red()!![3]
        repeat(500) { root.host.logJs(2, "Uncaught Error: b") }
        rest()
        assertSame(view, root.uncaughtErrorPanel!!.view)
        assertEquals("Uncaught Error: a\n(+501 more)", view.text.toString())
        assertEquals(bottom, red()!![3])
        assertEquals("the last child stays the container of an open Modal", children, root.childCount)
        assertFalse("no new layout of the page", root.isLayoutRequested)
    }

    @Test
    fun aTouchGoesToThePageBelowThePanel() {
        val root = card(debuggable = true)
        root.host.logJs(2, "Uncaught Error: x")
        rest()
        val heard = mutableListOf<String>()
        fun hear(view: View, name: String) = view.setOnTouchListener { _, _ -> heard += name; true }
        hear(root.uncaughtErrorPanel!!.view, "panel")
        hear(root.pageScrollView, "page")
        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 100f, 115f, 0)
        assertTrue("the panel is there", isRed(colorAt(100, 115)))
        page.dispatchTouchEvent(down)
        down.recycle()
        assertEquals(listOf("page"), heard)
    }

    @Test
    fun thePanelFollowsTheRoot() {
        val root = card(debuggable = true)
        root.host.logJs(2, "Uncaught Error: x")
        rest()
        root.layoutParams = FrameLayout.LayoutParams(200, 300).apply { leftMargin = 150; topMargin = 20 }
        rest()
        val (left, top, right, _) = red()!!
        assertEquals(listOf(158, 28, 341), listOf(left, top, right))
    }

    /** `bake dev` can connect after an error, and its first reload empties the root for another bundle. */
    @Test
    fun anotherDocumentStartsWithoutTheErrorsOfTheOldOne() {
        val root = card(debuggable = true)
        root.host.logJs(2, "Uncaught Error: of the old document")
        rest()
        assertTrue(red() != null)
        root.releaseDocumentChrome()
        assertNull(red())
        root.host.logJs(2, "Uncaught Error: of the new one")
        rest()
        assertEquals("Uncaught Error: of the new one", root.uncaughtErrorPanel!!.view.text.toString())
    }

    @Test
    fun aClosedRootHearsOfNoError() {
        val heard = mutableListOf<String>()
        val root = card(debuggable = true)
        root.onUncaughtError = { heard += it }
        root.host.logJs(2, "Uncaught Error: before")
        root.destroy()
        root.host.logJs(2, "Uncaught Error: after")
        page.removeView(root)
        val next = card(debuggable = true)
        next.onUncaughtError = { heard += it }
        next.host.logJs(2, "Uncaught Error: new")
        rest()
        assertNull(root.uncaughtErrorPanel)
        assertNull(root.onUncaughtError)
        assertEquals(listOf("Uncaught Error: new"), heard)
        assertEquals(heard.single(), next.uncaughtErrorPanel!!.view.text.toString())
    }
}
