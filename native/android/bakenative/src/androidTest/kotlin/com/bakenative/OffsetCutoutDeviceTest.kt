package com.bakenative

import android.content.pm.ActivityInfo
import android.graphics.Rect
import android.view.View
import android.view.WindowManager.LayoutParams
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Real window insets, including the cutout that the Android 9 emulator moves to a side on rotation. */
@Suppress("DEPRECATION")
class OffsetCutoutDeviceTest {
    private val tall = "com.android.internal.display.cutout.emulation.tall"

    private fun overlays(w: Android9Windows) = w.shell("cmd overlay list --user 0").lineSequence()
        .map { it.trim() }.filter { "com.android.internal.display.cutout.emulation." in it }.sorted().toList()

    private data class Window(val rotation: Int, val frame: Rect, val top: Int, val left: Int, val right: Int)

    private fun window(view: View): Window {
        val cutout = view.rootWindowInsets.displayCutout
        return Window(
            view.display.rotation, view.frameOnScreen(), cutout?.safeInsetTop ?: 0,
            cutout?.safeInsetLeft ?: 0, cutout?.safeInsetRight ?: 0,
        )
    }

    private enum class Edge { TOP, LEFT, RIGHT }

    /** The expected strip is the intersection of the window's unsafe edge and the measured card. */
    private fun checkEdge(w: Android9Windows, screen: ImeTestScreen, edge: Edge, depth: Int) {
        val win = screen.read { window(screen.decor) }
        val width = win.frame.width()
        val height = win.frame.height()
        val failures = mutableListOf<String>()
        for (gap in listOf(depth / 2, depth + 8)) {
            screen.main {
                screen.parent.setPadding(
                    if (edge == Edge.LEFT) gap else width / 6,
                    if (edge == Edge.TOP) gap else height / 6,
                    if (edge == Edge.RIGHT) gap else width / 6,
                    height / 4,
                )
                screen.root.requestApplyInsets()
            }
            w.waitFor("SETUP: card at $edge gap=$gap", 8000) {
                val card = screen.root.frameOnScreen()
                val pending = screen.root.isLayoutRequested
                val actual = when (edge) {
                    Edge.TOP -> card.top - win.frame.top
                    Edge.LEFT -> card.left - win.frame.left
                    Edge.RIGHT -> win.frame.right - card.right
                }
                (!pending && actual == gap) to "actual=$actual pending=$pending card=$card window=$win"
            }
            screen.instrumentation.waitForIdleSync()
            val (card, px, dp) = screen.read {
                val root = screen.root
                val side = when (edge) { Edge.TOP -> 0; Edge.RIGHT -> 1; Edge.LEFT -> 3 }
                Triple(root.frameOnScreen(), root.currentWindowSafeAreaPx()[side], root.effectiveInsetDpForTest[side])
            }
            assertTrue("SETUP: offset, smaller card $card in $win", win.frame.contains(card) &&
                card.left > win.frame.left && card.top > win.frame.top && card.width() < width && card.height() < height)
            val strip = Rect(win.frame)
            when (edge) {
                Edge.TOP -> strip.bottom = strip.top + depth
                Edge.LEFT -> strip.right = strip.left + depth
                Edge.RIGHT -> strip.left = strip.right - depth
            }
            val expected = if (!strip.intersect(card)) 0 else if (edge == Edge.TOP) strip.height() else strip.width()
            assertTrue("SETUP: partial then clear, edge=$edge depth=$depth gap=$gap overlap=$expected card=$card",
                if (gap < depth) expected in 1 until depth else expected == 0)
            val record = "$edge window=$win card=$card expected=$expected px, got $px px and $dp dp"
            android.util.Log.i("Android9Windows", record)
            if (px != expected || kotlin.math.abs(dp * screen.root.density - expected) > 0.01f) failures += record
        }
        assertTrue("cutout overlap: ${failures.joinToString()}", failures.isEmpty())
    }

    /** Look at the system window itself. FLAG_FULLSCREEN alone only says what we requested. */
    private fun statusBar(w: Android9Windows): Pair<Boolean, String> {
        val bars = w.shell("dumpsys window windows").split(Regex("Window #\\d+ "))
            .filter { Regex("\\bty=STATUS_BAR\\b").containsMatchIn(it) }
        val bar = bars.singleOrNull() ?: return false to "statusBarCount=${bars.size}"
        val visible = Regex("\\bisVisible=(true|false)").find(bar)?.groupValues?.get(1)
        val onScreen = Regex("\\bisOnScreen=(true|false)").find(bar)?.groupValues?.get(1)
        return (visible == "false" && onScreen == "false") to "statusBarVisible=$visible onScreen=$onScreen"
    }

    private fun <T> portrait(w: Android9Windows, withCutout: Boolean, action: (ImeTestScreen) -> T): T =
        w.withTask(ImeTestPlainActivity::class.java) { activity ->
            w.requirePortrait(activity)
            val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_RESIZE, activity.javaClass, startedActivity = activity)
            screen.main {
                // Hide the status bar so its height cannot stand in for the cutout.
                activity.window.addFlags(LayoutParams.FLAG_FULLSCREEN)
                activity.window.attributes = activity.window.attributes.apply {
                    layoutInDisplayCutoutMode = LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
                screen.decor.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                screen.hostField.visibility = View.GONE
                screen.root.ignoresSafeArea = true
            }
            screen.lookBeforeEachFrame()
            w.waitForSample("SETUP: edge-to-edge portrait, tall=$withCutout", 8000) {
                val (hidden, status) = statusBar(w)
                screen.read {
                    val insets = screen.decor.rootWindowInsets
                    val cutout = insets?.displayCutout
                    val systemTop = insets?.systemWindowInsetTop
                    val safeTop = cutout?.safeInsetTop ?: 0
                    val bounds = cutout?.boundingRects.orEmpty()
                    val top = bounds.singleOrNull()
                    val parent = screen.parent.frameOnScreen()
                    val decor = screen.decor.frameOnScreen()
                    // Android 9 includes the unsafe strip in the system inset even with the status bar hidden.
                    val matches = if (withCutout) {
                        top != null && !top.isEmpty && top.top == 0 && top.height() == safeTop && systemTop == safeTop
                    } else {
                        bounds.isEmpty() && safeTop == 0 && systemTop == 0
                    }
                    (hidden && matches && !decor.isEmpty && parent == decor && decor.top == 0) to
                        "$status systemTop=$systemTop safeTop=$safeTop bounds=$bounds parent=$parent decor=$decor"
                }
            }
            action(screen)
        }

    private fun verifyWindow(w: Android9Windows, screen: ImeTestScreen, expected: Window, orientation: Int) {
        w.waitFor("RESTORE: expected $expected orientation=$orientation split=false", 8000) {
            val decor = screen.decor
            val activity = screen.activity
            val attached = decor.isAttachedToWindow
            val actual = if (attached && decor.rootWindowInsets != null) window(decor) else null
            val requested = activity.requestedOrientation
            val split = activity.isInMultiWindowMode
            (actual == expected && requested == orientation && !split) to
                "actual=$actual attached=$attached orientation=$requested split=$split"
        }
    }

    private fun checkCutout(w: Android9Windows, screen: ImeTestScreen) {
        val upright = screen.read { window(screen.decor) }
        checkEdge(w, screen, Edge.TOP, upright.top)
        val activity = screen.activity
        val previous = screen.read { activity.requestedOrientation }
        w.during(restore = {
            screen.main { activity.requestedOrientation = previous }
            verifyWindow(w, screen, upright, previous)
        }) {
            screen.main { activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
            w.waitFor("SETUP: a side cutout in landscape") {
                val decor = screen.decor
                val cutout = decor.rootWindowInsets?.displayCutout
                (decor.width > decor.height && cutout != null && (cutout.safeInsetLeft > 0 || cutout.safeInsetRight > 0)) to
                    "frame=${decor.frameOnScreen()} left=${cutout?.safeInsetLeft} right=${cutout?.safeInsetRight}"
            }
            val sideways = screen.read { window(screen.decor) }
            w.note("landscape: $sideways")
            check(sideways.frame.width() > sideways.frame.height() && (sideways.left > 0 || sideways.right > 0)) {
                "SETUP: the tall cutout has to lie on a side in landscape: $sideways"
            }
            if (sideways.left > 0) checkEdge(w, screen, Edge.LEFT, sideways.left)
            else checkEdge(w, screen, Edge.RIGHT, sideways.right)
        }
    }

    @Test
    fun onlyTheCutoutOverTheCardCounts() {
        val w = Android9Windows(InstrumentationRegistry.getInstrumentation())
        w.observe { exerciseOverlay(w) }
    }

    private fun exerciseOverlay(w: Android9Windows) {
        val original = overlays(w)
        w.note("before: $original")
        check("[ ] $tall" in original && original.none { it.startsWith("[x]") }) {
            "SETUP: need tall available and all cutouts off, overlays=$original"
        }
        // An overlay changes system resources and can recreate the activity. Change it between
        // tasks and compare like-for-like edge-to-edge windows, never a detached decor.
        val (initial, orientation) = portrait(w, withCutout = false) { screen ->
            screen.read { window(screen.decor) to screen.activity.requestedOrientation }
        }
        w.note("before: $initial orientation=$orientation")
        w.during(restore = {
            w.shell("cmd overlay disable --user 0 $tall")
            val restored = overlays(w)
            w.note("restored overlays: $restored")
            assertEquals("RESTORE: cutout overlays", original, restored)
            portrait(w, withCutout = false) { verifyWindow(w, it, initial, orientation) }
        }) {
            w.shell("cmd overlay enable --user 0 $tall")
            val enabled = overlays(w)
            w.note("enabled overlays: $enabled")
            check("[x] $tall" in enabled) { "SETUP: could not enable tall, overlays=$enabled" }
            portrait(w, withCutout = true) { checkCutout(w, it) }
        }
    }
}
