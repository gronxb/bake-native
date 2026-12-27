package com.bakenative

import android.graphics.Color
import android.graphics.Rect
import android.os.Looper
import android.view.View
import android.view.Window
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.batch.HostNodeKind
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** BottomSheet is an explicit Modal with a bottom-aligned surface. The host card stops above the system bar. */
@Suppress("DEPRECATION")
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], qualifiers = WINDOW_400_BY_800, shadows = [ShadowRootWithLayers::class], instrumentedPackages = ["com.bakenative"])
class SheetNavigationIconsTest {
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    private val activity = controller.get()
    private val host = activity.window
    private val root = run {
        BakeNativeRootView.skipNativeInitForTest = true
        try { BakeNativeRootView(activity) } finally { BakeNativeRootView.skipNativeInitForTest = false }
    }
    private val views = root.host.batchRegistry
    private val modal: BakeModalView
    private val surface: BakeView
    private val bar = 48

    init {
        root.nativeHandle = 1L
        val page = FrameLayout(activity)
        page.setBackgroundColor(0xfff1f5f9.toInt())
        page.addView(root, FrameLayout.LayoutParams(300, 240).apply { leftMargin = 24; topMargin = 100 })
        activity.setContentView(page)
        // React and Octane both mount bake-modal > bake-container.bake-ui-sheet > bake-scroll.
        views.commit {
            views.createView(2L, HostNodeKind.Modal, 0)
            views.insertChild(1L, 2L, 0)
            views.createView(3L, HostNodeKind.View, 0)
            views.insertChild(2L, 3L, 0)
            views.createView(4L, HostNodeKind.ScrollView, 0)
            views.insertChild(3L, 4L, 0)
        }
        modal = views.lookup(2L) as BakeModalView
        surface = views.lookup(3L) as BakeView
        rest()
    }

    private fun rest() = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(200))

    @After
    fun close() {
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
    }

    private fun buttons(window: Window): String =
        if (window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR != 0) "dark" else "white"

    private fun open(hostColor: Int, sheet: Int, atBottom: Boolean = true): Window {
        host.navigationBarColor = hostColor
        host.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or
            if (hostColor == Color.WHITE) View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR else 0
        val width = host.decorView.width
        val height = host.decorView.height
        val place = IntArray(2).also { root.getLocationInWindow(it) }
        assertTrue("offset card", place[0] > 0 && place[1] > 0 && root.width < width && place[1] + root.height < height - bar)
        ShadowRootWithLayers.layers = listOf(ShadowRootWithLayers.Layer(modal, true, width.toFloat(), height.toFloat()))
        root.syncOverlayAndScrollLock()
        rest()
        assertNull("legacy sheet", root.sheetState.dialog)
        val window = checkNotNull(root.modalState.dialog?.window)
        val container = checkNotNull(root.modalState.container)
        assertSame(window.decorView, surface.rootView)
        val bars = Rect(0, 0, 0, bar)
        val insets = insetsBelow30(bars, bars)
        tellWindow(window.decorView, insets)
        container.dispatchApplyWindowInsets(insets)
        val w = container.width
        val h = container.height
        assertTrue("modal reaches outside the card", w > root.width && h > root.height)
        val bottom = if (atBottom) h else place[1] + root.height
        modal.applyFrame(0, 0, w, h)
        surface.applyFrame(0, bottom - 180, w, bottom)
        surface.applyVisual(sheet, 20f, 20f, 0f, 0f, 0f, 0, 1f, true, 0f)
        root.onAfterNativeMutation()
        assertEquals("modal bottom inset", bar.toFloat(), root.modalState.lastInsetBottom, 0f)
        assertEquals("transparent system strip", Color.TRANSPARENT, window.navigationBarColor)
        assertEquals("sheet paint", sheet, surface.backgroundArgb)
        assertEquals("sheet across the window", w, surface.width)
        assertEquals("sheet bottom", bottom, surface.bottom)
        assertEquals("host keeps its strip", hostColor, host.navigationBarColor)
        assertEquals("host keeps its buttons", if (hostColor == Color.BLACK) "white" else "dark", buttons(host))
        assertTrue("status icons stay dark", window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR != 0)
        return window
    }

    @Test
    fun whiteSheetOverBlackHostStrip() {
        val window = open(Color.BLACK, Color.WHITE)
        assertEquals("white sheet behind transparent strip", "dark", buttons(window))
    }

    @Test
    fun darkSheetOverWhiteHostStrip() {
        val window = open(Color.WHITE, 0xff1c1c1e.toInt())
        assertEquals("dark sheet behind transparent strip", "white", buttons(window))
    }

    @Test
    fun aSurfaceThatStopsAtTheCardLeavesTheHostContrast() {
        val window = open(Color.BLACK, Color.WHITE, atBottom = false)
        assertEquals("the card ends above the strip", "white", buttons(window))
    }
}
