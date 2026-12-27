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
    private fun checkEdge(screen: ImeTestScreen, edge: Edge, depth: Int) {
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
            screen.waitFor("SETUP: card at $edge gap=$gap") {
                val card = screen.root.frameOnScreen()
                !screen.root.isLayoutRequested && when (edge) {
                    Edge.TOP -> card.top - win.frame.top
                    Edge.LEFT -> card.left - win.frame.left
                    Edge.RIGHT -> win.frame.right - card.right
                } == gap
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
            assertTrue("SETUP: partial then clear", if (gap < depth) expected in 1 until depth else expected == 0)
            val record = "$edge window=$win card=$card expected=$expected px, got $px px and $dp dp"
            android.util.Log.i("Android9Windows", record)
            if (px != expected || kotlin.math.abs(dp * screen.root.density - expected) > 0.01f) failures += record
        }
        assertTrue("cutout overlap: ${failures.joinToString()}", failures.isEmpty())
    }

    @Test
    fun onlyTheCutoutOverTheCardCounts() {
        val w = Android9Windows(InstrumentationRegistry.getInstrumentation())
        val original = overlays(w)
        w.note("before: $original")
        check("[ ] $tall" in original && original.none { it.startsWith("[x]") }) {
            "SETUP: need the stock emulator with its tall cutout available and no cutout selected"
        }
        val activity = w.launch(ImeTestPlainActivity::class.java)
        try {
            w.requirePortrait(activity)
            val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_RESIZE, activity.javaClass, startedActivity = activity)
            val previous = screen.read { activity.requestedOrientation }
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
            screen.waitFor("SETUP: edge-to-edge decor") {
                screen.decor.rootWindowInsets.systemWindowInsetTop == 0 && screen.parent.frameOnScreen().top == screen.decor.frameOnScreen().top
            }
            val initial = screen.read { window(screen.decor) }
            w.note("before: $initial")
            try {
                w.shell("cmd overlay enable --user 0 $tall")
                check("[x] $tall" in overlays(w)) { "SETUP: could not enable the tall display cutout" }
                screen.waitFor("SETUP: a real cutout above the card") {
                    val insets = screen.decor.rootWindowInsets
                    (insets.displayCutout?.safeInsetTop ?: 0) > insets.systemWindowInsetTop
                }
                checkEdge(screen, Edge.TOP, screen.read { window(screen.decor).top })
                screen.main { activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
                val sideVisible = screen.comes(10000) {
                    val cutout = screen.decor.rootWindowInsets?.displayCutout
                    screen.decor.width > screen.decor.height && cutout != null &&
                        (cutout.safeInsetLeft > 0 || cutout.safeInsetRight > 0)
                }
                val sideways = screen.read { window(screen.decor) }
                w.note("landscape: $sideways")
                check(sideVisible && (sideways.left > 0 || sideways.right > 0)) {
                    "SETUP: the tall cutout has to lie on a side in landscape: $sideways"
                }
                if (sideways.left > 0) checkEdge(screen, Edge.LEFT, sideways.left)
                else checkEdge(screen, Edge.RIGHT, sideways.right)
            } finally {
                try {
                    screen.main { activity.requestedOrientation = previous }
                } finally {
                    w.shell("cmd overlay disable --user 0 $tall")
                }
                val restored = overlays(w)
                w.note("restored overlays: $restored")
                assertEquals("RESTORE: cutout overlays", original, restored)
                screen.waitFor("RESTORE: original rotation, window bounds and insets") {
                    screen.decor.isAttachedToWindow && screen.decor.rootWindowInsets != null &&
                        window(screen.decor) == initial && activity.requestedOrientation == previous && !activity.isInMultiWindowMode
                }
                w.note("restored window: ${screen.read { window(screen.decor) }}")
            }
        } finally {
            w.close(activity)
        }
    }
}
