package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import java.io.Closeable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private val launchColor = Color.rgb(18, 20, 22)
private val pageColor = Color.rgb(207, 229, 241)

/** The host sets its launch drawable before Android draws this activity. No bundle yet. */
class LaunchProbeActivity : ImeTestActivity() {
    lateinit var root: BakeNativeRootView
    internal lateinit var launchCapture: LaunchCapture
        private set

    @Suppress("DEPRECATION")
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.setBackgroundDrawable(ColorDrawable(launchColor))
        window.statusBarColor = Color.DKGRAY
        window.navigationBarColor = Color.BLACK
        root = BakeNativeRootView(this).apply {
            isAppRoot = true
            syncsHostWindowChrome = true
        }
        setContentView(root)
        launchCapture = LaunchCapture(root)
    }

    override fun onDestroy() {
        root.destroy()
        super.onDestroy()
    }
}

class FirstWindowDeviceTest {
    private val w = AfterRunWindows()

    @Before fun checkApi() = w.requireWindowApi()

    /** Wait for a draw and a subsequent frame before capturing the real screen. */
    private fun picture(view: View, launch: LaunchProbeActivity? = null, check: (Bitmap) -> Unit) {
        val done = CountDownLatch(1)
        w.main {
            view.invalidate()
            view.postOnAnimation { view.postOnAnimation { done.countDown() } }
        }
        assertTrue("SETUP: frame arrived", done.await(5, TimeUnit.SECONDS))
        w.instrumentation.waitForIdleSync()
        if (launch != null) return launch.launchCapture.picture(w, launch.window, check)
        val screen = checkNotNull(w.instrumentation.uiAutomation.takeScreenshot())
        try { check(screen) } finally { screen.recycle() }
    }

    @Suppress("DEPRECATION")
    @Test fun launchDrawableSurvivesUntilTheFirstPage() {
        w.task(LaunchProbeActivity::class.java) { host ->
            val probe = host as LaunchProbeActivity
            val root = probe.root
            val window = host.window
            fun colors(stage: String, painted: Boolean) {
                val page = if (painted) pageColor else launchColor
                fun color(view: View) = (view.background as? ColorDrawable)?.color ?: Color.TRANSPARENT
                val state = w.main {
                    listOf(color(root), color(root.pageScrollView), color(window.decorView), window.statusBarColor, window.navigationBarColor)
                }
                val expected = if (painted) List(5) { page } else
                    listOf(Color.TRANSPARENT, Color.TRANSPARENT, launchColor, Color.DKGRAY, Color.BLACK)
                assertEquals(stage, expected, state)
                val box = w.main { root.afterRunFrame() }
                picture(root, if (painted) null else probe) { screen -> assertEquals("$stage screen pixel at $box", page, screen.getPixel(box.centerX(), box.centerY())) }
            }
            colors("before bundle", false)
            w.main {
                probe.launchCapture.remove()
                val page = """
                    var box = __bn.create(0);
                    __bn.attr(box, "style", "width: 100%; height: 100%; background-color: #cfe5f1");
                    __bn.insert(__bn.root(), box, null);
                    __bn.commit();
                """.trimIndent()
                root.loadBundle(null, page.toByteArray(), root.width / root.density, root.height / root.density)
                root.hydrate()
            }
            w.instrumentation.waitForIdleSync()
            colors("first page", true)
        }
    }

    private fun verifyPanel(bitmap: Bitmap, card: Rect, gap: Int, medium: String) {
        val red = Rect()
        val row = IntArray(bitmap.width)
        for (y in 0 until bitmap.height) {
            bitmap.getPixels(row, 0, row.size, 0, y, row.size, 1)
            for (x in row.indices) {
                val color = row[x]
                if (Color.red(color) > 150 && Color.green(color) < 60 && Color.blue(color) < 60) {
                    red.union(x, y, x + 1, y + 1)
                }
            }
        }
        val where = "$medium red=$red card=$card gap=$gap"
        assertEquals(where, card.left + gap, red.left)
        assertEquals(where, card.right - gap, red.right)
        assertEquals(where, card.top + gap, red.top)
        assertTrue(where, red.height() in 1..(card.height() / 2))
    }

    @Test fun uncaughtErrorBeforeFirstPageStaysInsideTheCard() {
        w.task(ImeTestPlainActivity::class.java) { activity ->
            val parent = w.main { FrameLayout(activity).apply { setBackgroundColor(Color.BLUE) } }
            val root = w.main { BakeNativeRootView(activity) }
            Closeable { w.main { root.destroy() } }.use {
                w.main {
                    activity.setContentView(parent)
                    parent.addView(root, FrameLayout.LayoutParams(600, 500).apply { leftMargin = 60; topMargin = 120 })
                }
                w.await("SETUP: offset root") {
                    w.main {
                        val card = root.afterRunFrame()
                        val bounds = parent.afterRunFrame()
                        (bounds.contains(card) && card.width() == 600 && card.height() == 500) to "$card in $bounds"
                    }
                }
                assertTrue("SETUP: debug panel enabled and absent", w.main { root.showsUncaughtErrors && root.uncaughtErrorPanel == null })
                w.main { root.host.logJs(2, "Uncaught Error: test before the first page") }
                w.await("panel appeared") {
                    w.main {
                        val panel = root.uncaughtErrorPanel?.view
                        (panel != null && panel.width > 0 && panel.height > 0) to "panel=${panel?.afterRunFrame()}"
                    }
                }
                val gap = (8 * root.density).roundToInt()
                val card = w.main { root.afterRunFrame() }
                val bounds = w.main { parent.afterRunFrame() }
                val software = Bitmap.createBitmap(bounds.width(), bounds.height(), Bitmap.Config.ARGB_8888)
                try {
                    w.main { parent.draw(Canvas(software)) }
                    verifyPanel(software, Rect(card).apply { offset(-bounds.left, -bounds.top) }, gap, "software")
                } finally { software.recycle() }
                picture(parent) { screen ->
                    val cropped = Bitmap.createBitmap(screen, bounds.left, bounds.top, bounds.width(), bounds.height())
                    try {
                        verifyPanel(cropped, Rect(card).apply { offset(-bounds.left, -bounds.top) }, gap, "display")
                    } finally { if (cropped !== screen) cropped.recycle() }
                }
            }
        }
    }
}
