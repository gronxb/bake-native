package com.bakenative

import android.graphics.Color
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import android.view.Window
import android.view.WindowInsets
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import com.bakenative.batch.DecodedPaint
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
import org.robolectric.util.ReflectionHelpers

/** BottomSheet is an explicit Modal with a bottom-aligned surface. The host card stops above the system bar. */
@Suppress("DEPRECATION")
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 29, 30, 34],
    qualifiers = WINDOW_400_BY_800,
    shadows = [ShadowRootWithLayers::class],
    instrumentedPackages = ["com.bakenative"],
)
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
        if (activity.isDestroyed) return
        root.syncOverlayAndScrollLock()
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
    }

    private fun buttons(window: Window): String {
        if (window !== host) window.decorView.viewTreeObserver.dispatchOnPreDraw()
        val dark = window.decorView.systemUiVisibility and View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR != 0
        if (Build.VERSION.SDK_INT >= 30 && window !== host) {
            val bits = window.insetsController!!.systemBarsAppearance
            val navigation = android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            assertEquals("new and old navigation flags agree", dark, bits and navigation != 0)
        }
        return if (dark) "dark" else "white"
    }

    private fun inset(window: Window, bottom: Int, side: Int = 0) {
        val bars = Rect(0, 0, side, bottom)
        val insets = if (Build.VERSION.SDK_INT < 30) {
            insetsBelow30(bars, bars).also { tellWindow(window.decorView, it) }
        } else {
            WindowInsets.Builder().setInsets(WindowInsets.Type.navigationBars(), Insets.of(bars)).build()
        }
        checkNotNull(root.modalState.container).dispatchApplyWindowInsets(insets)
    }

    private fun open(hostColor: Int, sheet: Int, atBottom: Boolean = true, opacity: Float = 1f): Window {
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
        inset(window, bar)
        val w = container.width
        val h = container.height
        assertTrue("modal reaches outside the card", w > root.width && h > root.height)
        val bottom = if (atBottom) h else place[1] + root.height
        modal.applyFrame(0, 0, w, h)
        surface.applyFrame(0, bottom - 180, w, bottom)
        surface.applyVisual(sheet, 20f, 20f, 0f, 0f, 0f, 0, opacity, true, 0f)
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

    @Test
    fun theFrontSurfaceCanBeInsideAClearWrapper() {
        val window = open(Color.BLACK, Color.WHITE)
        val wrapper = BakeView(activity)
        modal.removeView(surface)
        modal.addView(wrapper)
        wrapper.addView(surface)
        wrapper.applyFrame(0, 0, modal.width, modal.height)
        root.onAfterNativeMutation()
        assertEquals("nested white surface", "dark", buttons(window))
        val other = BakeView(activity)
        wrapper.addView(other)
        other.applyFrame(0, surface.top, surface.right, surface.bottom)
        other.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f)
        root.onAfterNativeMutation()
        assertEquals("black surface in front", "white", buttons(window))
        surface.translationZ = 2f
        assertEquals("higher white surface", "dark", buttons(window))
        surface.translationZ = 0f
        assertEquals("equal Z leaves the last child in front", "white", buttons(window))
        other.visibility = View.GONE
        root.onAfterNativeMutation()
        assertEquals("white again", "dark", buttons(window))
    }

    private fun slide(y: Float) = root.host.setTransformDirect(3L, 1f, 0f, 0f, 1f, 0f, y, 50f, 50f)

    @Test
    fun openingAndSnappingBackNeedNoCommitAtRest() {
        slide(180f)
        val window = open(Color.BLACK, Color.WHITE)
        assertEquals("still below the window", "white", buttons(window))
        slide(0f)
        assertEquals("opening finished", "dark", buttons(window))
        slide(100f)
        root.onAfterNativeMutation()
        assertEquals("80 pixels of the sheet still cover the 48-pixel strip", "dark", buttons(window))
        slide(40f)
        assertEquals("still covering", "dark", buttons(window))
        slide(0f)
        assertEquals("snap finished", "dark", buttons(window))
    }

    @Test
    fun fadingOutRevealsTheLowerSurfaceWithoutACommit() {
        val window = open(Color.WHITE, Color.WHITE)
        val lower = BakeView(activity)
        modal.addView(lower, 0)
        lower.applyFrame(0, surface.top, modal.width, modal.height)
        lower.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        root.onAfterNativeMutation()
        assertEquals("white sheet", "dark", buttons(window))
        root.host.setOpacityDirect(3L, 0f)
        assertEquals("black lower surface", "white", buttons(window))
    }

    @Test
    fun slidingOutRevealsTheHostWithoutACommit() {
        val window = open(Color.BLACK, Color.WHITE)
        assertEquals("white sheet", "dark", buttons(window))
        slide(180f)
        assertEquals("sheet is offscreen", "white", buttons(window))
    }

    @Test
    fun slidingBackCoversTheStripBeforeTheTransformReachesIdentity() {
        slide(180f)
        val window = open(Color.BLACK, Color.WHITE)
        surface.applyVisual(Color.WHITE, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f)
        assertEquals("offscreen", "white", buttons(window))
        slide(132f)
        assertEquals("exactly 48 pixels remain", "dark", buttons(window))
    }

    @Test
    fun twentyDragFramesKeepContrastUntilTheEdgeCrossesTheStrip() {
        val window = open(Color.BLACK, Color.WHITE)
        surface.applyVisual(Color.WHITE, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f)
        val observer = window.decorView.viewTreeObserver
        var changes = 0
        val watch = ModalStripWatch(root.modalState, root.density) { changes++ }
        watch.start(observer)
        assertEquals("white sheet", "dark", buttons(window))
        assertEquals("initial write", 1, changes)
        changes = 0
        fun frame(y: Float) {
            slide(y)
            observer.dispatchOnPreDraw()
        }
        observer.dispatchOnPreDraw()
        assertEquals("no repeat write on the next frame", 0, changes)
        repeat(20) { frame((it + 1) * 6f) }
        assertEquals("still covering", 0, changes)
        assertEquals("dark", buttons(window))
        frame(133f)
        assertEquals("47 pixels remain", 1, changes)
        assertEquals("white", buttons(window))
        frame(140f)
        assertEquals("still short", 1, changes)
        watch.stop()
    }

    @Test
    fun fiveHundredRowsStayBehindTheScrollViewport() {
        val window = open(Color.BLACK, Color.WHITE)
        val scroll = views.lookup(4L) as BakeScroll
        scroll.applyFrame(0, 0, surface.width, surface.height)
        repeat(500) { i ->
            val row = BakeView(activity)
            scroll.addView(row)
            row.applyFrame(0, i * 60, scroll.width, i * 60 + 60)
            row.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        }
        val seen = mutableListOf<View>()
        val color = root.modalState.bottomStripColor(root.density) { seen.add(it) }
        assertEquals(listOf(modal, surface, scroll), seen)
        assertEquals(Color.WHITE, color)
        assertEquals("transparent viewport", "dark", buttons(window))
        scroll.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f)
        assertEquals("opaque viewport", "white", buttons(window))
    }

    private fun watches(observer: ViewTreeObserver): Int {
        if (!observer.isAlive) return 0
        val listeners: Any = ReflectionHelpers.getField(observer, "mOnPreDrawListeners") ?: return 0
        val data: List<*> = ReflectionHelpers.getField(listeners, "mData")
        return data.count { it is ModalStripWatch }
    }

    @Test
    fun dismissingAtRestOrMidSlideRemovesTheListener() {
        for (dy in listOf(0f, 100f)) {
            val window = open(Color.BLACK, Color.WHITE)
            val observer = window.decorView.viewTreeObserver
            assertEquals(1, watches(observer))
            slide(dy)
            ShadowRootWithLayers.layers = emptyList()
            root.syncOverlayAndScrollLock()
            assertEquals(0, watches(observer))
            assertNull(root.modalState.stripWatch)
            rest()
        }
    }

    @Test
    fun theSameContainerCanDetachAndReattachBeforeDismissal() {
        val window = open(Color.BLACK, Color.WHITE)
        val container = checkNotNull(root.modalState.container)
        val parent = container.parent as android.view.ViewGroup
        val index = parent.indexOfChild(container)
        val observer = window.decorView.viewTreeObserver
        assertEquals(1, watches(observer))
        parent.removeView(container)
        assertEquals(0, watches(observer))
        parent.addView(container, index)
        assertEquals(1, watches(observer))
        assertEquals("attached again", "dark", buttons(window))
    }

    @Test
    fun destroyingTheActivityRemovesTheListener() {
        val observer = open(Color.BLACK, Color.WHITE).decorView.viewTreeObserver
        assertEquals(1, watches(observer))
        root.nativeHandle = 0L
        controller.pause().stop().destroy()
        assertEquals(0, watches(observer))
        assertNull(root.modalState.stripWatch)
    }

    private fun footer(color: Int): BakeView {
        val child = BakeView(activity)
        surface.addView(child)
        child.applyFrame(0, surface.height - bar, surface.width, surface.height)
        child.applyVisual(color, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        root.onAfterNativeMutation()
        return child
    }

    @Test
    fun aDarkGradientFooterStopsTheSearchAtThePageIcons() {
        val window = open(Color.BLACK, Color.WHITE)
        val child = footer(Color.TRANSPARENT)
        assertEquals("clear footer", "dark", buttons(window))
        child.applyGradient(90f, 2, Color.BLACK, Color.DKGRAY, 0, 0, 0f, 1f, 0f, 0f)
        assertEquals("gradient hides the white sheet", "white", buttons(window))
    }

    @Test
    fun anImageFooterKeepsThePageIconsUntilItGoesAway() {
        val window = open(Color.BLACK, Color.WHITE)
        val image = BakeImageView(activity)
        image.setImageDrawable(android.graphics.drawable.ColorDrawable(Color.BLACK))
        surface.addView(image)
        image.applyFrame(0, surface.height - bar, surface.width, surface.height)
        assertEquals("image covers the strip", "white", buttons(window))
        image.visibility = View.GONE
        assertEquals("sheet visible", "dark", buttons(window))
    }

    @Test
    fun aCoveringBackgroundImageIsDifferentFromAnUnpaintedTextBox() {
        val window = open(Color.BLACK, Color.WHITE)
        val child = footer(Color.TRANSPARENT)
        val text = BakeText(activity)
        child.addView(text)
        text.applyFrame(0, 0, child.width, child.height)
        assertEquals("no text fill", "dark", buttons(window))
        child.applyBackgroundImage("missing.png", 0, 0, bundleAssetPrefix = null, bundleDir = null)
        assertEquals("pending image", "white", buttons(window))
    }

    @Test
    fun anUnknownSurfaceBehindAWhiteFillDoesNotHideIt() {
        val window = open(Color.BLACK, Color.WHITE)
        val image = BakeImageView(activity)
        image.setImageDrawable(android.graphics.drawable.ColorDrawable(Color.BLACK))
        modal.addView(image, 0)
        image.applyFrame(0, surface.top, modal.width, modal.height)
        assertEquals("white sheet in front", "dark", buttons(window))
        image.translationZ = 1f
        assertEquals("image in front", "white", buttons(window))
    }

    @Test
    fun theFootersBottomCurveCanMovePastTheStrip() {
        val window = open(Color.BLACK, Color.WHITE)
        val child = footer(Color.BLACK)
        child.applyFrame(0, 0, surface.width, surface.height)
        child.applyVisual(Color.BLACK, 0f, 0f, 12f, 12f, 0f, 0, 1f, false, 0f)
        child.translationY = 11f
        assertEquals("the curve still cuts the strip", "dark", buttons(window))
        child.translationY = 20f
        assertEquals("the whole curve is below the window", "white", buttons(window))
    }

    @Test
    fun theTopCurveCanReachTheStripBeforeTheBoxEdge() {
        val window = open(Color.BLACK, Color.WHITE)
        slide(112f)
        assertEquals("20 pixels above the strip", "dark", buttons(window))
        slide(113f)
        assertEquals("the rounded corner cuts the strip", "white", buttons(window))
    }

    @Test
    fun aBlackFooterCoversItsWhiteParent() {
        val window = open(Color.BLACK, Color.WHITE)
        footer(Color.BLACK)
        assertEquals("black footer", "white", buttons(window))
        slide(1f)
        assertEquals("footer moved with parent and no longer covers", "dark", buttons(window))
    }

    @Test
    fun repaintingOnlyTheChildChangesContrast() {
        val window = open(Color.BLACK, Color.WHITE)
        val child = footer(Color.WHITE)
        assertEquals("white footer", "dark", buttons(window))
        child.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        root.onAfterNativeMutation()
        assertEquals("black footer", "white", buttons(window))
    }

    @Test
    fun aScaledSheetDoesNotSupplyTheStrip() {
        val window = open(Color.BLACK, Color.WHITE)
        assertEquals("full width", "dark", buttons(window))
        root.host.setTransformDirect(3L, 0.5f, 0f, 0f, 1f, 0f, 0f, 50f, 50f)
        assertEquals("scaled", "white", buttons(window))
    }

    @Test
    fun aRotatedSheetDoesNotSupplyTheStrip() {
        val window = open(Color.BLACK, Color.WHITE)
        assertEquals("full width", "dark", buttons(window))
        root.host.setTransformDirect(3L, 0f, 1f, -1f, 0f, 0f, 0f, 50f, 50f)
        assertEquals("rotated", "white", buttons(window))
    }

    @Test
    fun aDirectFadeToOpaqueNeedsNoCommitAtRest() {
        val window = open(Color.BLACK, Color.WHITE, opacity = 0.25f)
        assertEquals("before fade", "white", buttons(window))
        root.host.setOpacityDirect(3L, 0.5f)
        assertEquals("still translucent", "white", buttons(window))
        root.host.setOpacityDirect(3L, 1f)
        assertEquals(1f, surface.alpha, 0f)
        assertEquals("direct fade finished", "dark", buttons(window))
    }

    @Test
    fun theLastMotionFrameAppliesTheFinalPaintBeforeCheckingTheButtons() {
        val window = open(Color.BLACK, Color.WHITE, opacity = 0.25f)
        // Stand in for nativeTickMotion: the core commits the paint, then returns the remaining motion count.
        root.devState.tickMotionForTest = { ms ->
            val finished = ms >= 100.0
            val paint = DecodedPaint(propertiesOnly = true, opacity = if (finished) 1f else 0.5f)
            root.withDeferredListSync { views.commit { views.applyPaint(3L, paint) } }
            if (finished) 0 else 1
        }
        root.motionFrameCallback.doFrame(50_000_000L)
        assertEquals(0.5f, surface.alpha, 0f)
        assertEquals("mid-transition", "white", buttons(window))
        root.motionFrameCallback.doFrame(100_000_000L)
        assertEquals(1f, surface.alpha, 0f)
        assertEquals("transition finished", "dark", buttons(window))
    }

    @Test
    fun theSheetCanFinishWhileADotOnThePageKeepsPulsing() {
        views.commit {
            views.createView(5L, HostNodeKind.View, 0)
            views.insertChild(1L, 5L, 1)
            views.setFrame(5L, 12f, 12f, 8f, 8f)
        }
        val dot = checkNotNull(views.lookup(5L))
        val window = open(Color.BLACK, Color.WHITE, opacity = 0.25f)
        // The sheet finishes at 100 ms. There is no frame with zero active motions.
        root.devState.tickMotionForTest = { ms ->
            root.withDeferredListSync {
                views.commit {
                    views.applyPaint(5L, DecodedPaint(propertiesOnly = true, opacity = if (ms == 100.0) 0.75f else 0.5f))
                    if (ms <= 100.0) {
                        views.applyPaint(3L, DecodedPaint(propertiesOnly = true, opacity = if (ms == 100.0) 1f else 0.5f))
                    }
                }
            }
            if (ms < 100.0) 2 else 1
        }
        root.motionFrameCallback.doFrame(50_000_000L)
        assertEquals("mid-transition", "white", buttons(window))
        root.motionFrameCallback.doFrame(100_000_000L)
        assertEquals(1f, surface.alpha, 0f)
        assertEquals(0.75f, dot.alpha, 0f)
        assertEquals("sheet finished while dot still active", "dark", buttons(window))
        root.motionFrameCallback.doFrame(150_000_000L)
        assertEquals(0.5f, dot.alpha, 0f)
        assertEquals("dot alone", "dark", buttons(window))
    }

    @Test
    fun paintAndInsetsCanChangeWithoutMovingTheSheet() {
        val window = open(Color.BLACK, Color.WHITE)
        inset(window, bottom = 0, side = bar)
        assertEquals("side strip", "white", buttons(window))
        inset(window, bar)
        assertEquals("bottom strip", "dark", buttons(window))
        surface.applyVisual(Color.BLACK, 20f, 20f, 0f, 0f, 0f, 0, 1f, true, 0f)
        root.onAfterNativeMutation()
        assertEquals("dark theme", "white", buttons(window))
    }

    @Test
    fun anotherModalUsesItsOwnContrastAndClosingRestoresTheHost() {
        val window = open(Color.BLACK, Color.WHITE)
        val first = ShadowRootWithLayers.layers
        val second = BakeModalView(activity)
        second.applyFrame(0, 0, modal.width, modal.height)
        root.pageScrollView.addView(second)
        ShadowRootWithLayers.layers = first + ShadowRootWithLayers.Layer(second, true, modal.width.toFloat(), modal.height.toFloat())
        root.syncOverlayAndScrollLock()
        assertEquals("empty modal above sheet", "white", buttons(window))
        ShadowRootWithLayers.layers = first
        root.syncOverlayAndScrollLock()
        assertEquals("sheet visible again", "dark", buttons(window))
        ShadowRootWithLayers.layers = emptyList()
        root.syncOverlayAndScrollLock()
        assertNull(root.modalState.dialog)
        assertEquals(Color.BLACK, host.navigationBarColor)
        assertEquals("white", buttons(host))
    }

    @Test
    fun onlyASolidOpaqueFillAcrossTheStripCanOverrideButtons() {
        val window = open(Color.BLACK, Color.WHITE)
        fun fallback(reason: String) {
            root.onAfterNativeMutation()
            assertEquals(reason, "white", buttons(window))
        }
        val w = modal.width
        val h = modal.height
        surface.applyFrame(5, h - 180, w, h)
        fallback("left edge uncovered")
        surface.applyFrame(0, h - bar + 1, w, h)
        fallback("top of strip uncovered")
        surface.applyFrame(0, h - 180, w, h)
        surface.alpha = 0.5f
        fallback("view opacity")
        surface.applyVisual(0x7fffffff, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f)
        fallback("paint alpha")
        surface.applyVisual(Color.WHITE, 0f, 0f, 0f, 0f, 0f, 0, 1f, true, 0f)
        surface.applyGradient(90f, 2, Color.BLACK, Color.WHITE, 0, 0, 0f, 1f, 0f, 0f)
        fallback("gradient")
        surface.applyGradient(0f, 0, 0, 0, 0, 0, 0f, 0f, 0f, 0f)
        surface.applyBackgroundImage("missing.png", 0, 0, bundleAssetPrefix = null, bundleDir = null)
        fallback("image")
        surface.applyBackgroundImage("", 0, 0, bundleAssetPrefix = null, bundleDir = null)
        root.onAfterNativeMutation()
        assertEquals("plain fill again", "dark", buttons(window))
    }
}
