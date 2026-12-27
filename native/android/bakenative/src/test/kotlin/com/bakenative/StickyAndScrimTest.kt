package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class StickyAndScrimTest {
    @get:Rule val coreListGoals = CoreListGoals()

    private fun createHost(activity: Activity): BakeViewHost = BakeViewHost(
        context = activity,
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Test
    fun fixedScrollPageShieldsTheListBelowEvenWhenItsContentFits() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val root = BakeView(activity)
        val row = View(activity)
        val page = BakeScroll(activity)
        var presses = 0
        row.setOnTouchListener { _, event ->
            if (event.actionMasked == MotionEvent.ACTION_DOWN) presses++
            true
        }
        root.addView(row)
        root.addView(page)
        root.applyFrame(0, 0, 400, 800)
        row.layout(0, 0, 400, 80)
        page.applyFrame(0, 0, 400, 800)
        val host = createHost(activity)
        host.applySticky(page, 16, 0f, 0f, 0f, 0f, 0f, 0f, 400f, 800f, 0f, 0f, 400f, 800f)

        fun tap() {
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(0, action * 16L, action, 100f, 40f, 0)
                root.dispatchTouchEvent(event)
                event.recycle()
            }
        }
        tap()
        assertEquals(0, presses)
        host.setHandlers(page, 12L, HANDLER_SCROLL_BOX_NONE)
        tap()
        assertEquals(1, presses)
        host.setHandlers(page, 12L, 0)
        tap()
        assertEquals(1, presses)
        root.removeView(page)
        tap()
        assertEquals(2, presses)
    }

    @Test
    fun bakeScrollDragDismissesKeyboardAndClearsEditTextFocus() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        val input = BakeTextInput(activity)
        content.addView(input)
        scroll.addView(content)
        activity.setContentView(scroll)

        scroll.applyFrame(0, 0, 400, 600)
        content.applyFrame(0, 0, 400, 1800)
        input.applyFrame(16, 16, 384, 64)

        assertTrue(input.requestFocus())
        assertTrue(input.hasFocus())

        val slop = ViewConfiguration.get(activity).scaledTouchSlop
        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 200f, 300f, 0)
        val move = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_MOVE, 200f, 300f - (slop + 24f), 0)
        val up = MotionEvent.obtain(0L, 32L, MotionEvent.ACTION_UP, 200f, 300f - (slop + 24f), 0)
        try {
            assertFalse(scroll.onInterceptTouchEvent(down))
            assertTrue(scroll.onInterceptTouchEvent(move))
            scroll.onTouchEvent(up)
        } finally {
            down.recycle()
            move.recycle()
            up.recycle()
        }

        assertFalse("Dragging BakeScroll should clear focus from focused EditText", input.hasFocus())
    }

    @Test
    fun bakeRecyclerListDragDismissesKeyboardAndClearsEditTextFocus() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val container = FrameLayout(activity)
        val list = BakeRecyclerList(activity)
        val input = BakeTextInput(activity)
        container.addView(list)
        container.addView(input)
        activity.setContentView(container)

        list.applyFrame(0, 0, 400, 600)
        input.applyFrame(16, 16, 384, 64)

        assertTrue(input.requestFocus())
        assertTrue(input.hasFocus())

        val dispatchScrollState = RecyclerView::class.java.getDeclaredMethod(
            "dispatchOnScrollStateChanged",
            Int::class.javaPrimitiveType,
        )
        dispatchScrollState.isAccessible = true
        dispatchScrollState.invoke(list, RecyclerView.SCROLL_STATE_DRAGGING)

        assertFalse("Dragging BakeRecyclerList should clear focus from focused EditText", input.hasFocus())
    }

    /** A `<List>`'s slots are where their rows are in the core's page coordinates: the host reports
     *  each slot's bound row and the list's scroll (dp) for the list node. */
    @Test
    fun bakeRecyclerListReportsBoundRowsAndScrollOffsetForItsNode() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        val rows = HashMap<Int, Int>()
        var offset = Pair(0f, 0f)
        val listNode = 42L
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onSetScrollOffset = { node, x, y -> if (node == listNode) offset = Pair(x, y) },
        )
        host.onSetListSlotRow = { node, slot, row -> if (node == listNode) rows[slot] = row }
        val container = FrameLayout(activity)
        val list = BakeRecyclerList(activity)
        container.addView(list)
        activity.setContentView(container)
        host.setHandlers(list, listNode, 1 shl 1)
        for (i in 0 until 5) host.insertChild(list, BakeView(activity), i)
        list.setListConfig(itemCount = 10, itemHeightDp = 36f)
        list.applyFrame(0, 0, 400, (108 * density).toInt())
        assertEquals(mapOf(0 to 0, 1 to 1, 2 to 2), rows.filterKeys { it < 3 })

        list.scrollBy(0, (150 * density).toInt())
        assertEquals(0f, offset.first, 0.01f)
        assertEquals(150f, offset.second, 1f / density)
        assertTrue("row 5 is bound to a slot: $rows", rows.containsValue(5))
        // Each bound slot's row is the one its view shows.
        for (child in 0 until list.childCount) {
            val holderView = list.getChildAt(child) as ViewGroup
            val row = list.getChildAdapterPosition(holderView)
            val slot = (0 until 5).single { rows[it] == row }
            assertSame(holderView, list.findViewHolderForAdapterPosition(row)?.itemView)
            assertTrue(slot in 0 until 5)
        }
    }

    /** `element.scrollTop` reads the offset of the core. So it hears of each scroll, also when no JavaScript listens. */
    @Test
    fun aScrollViewWithoutAListenerTellsTheCoreItsOffset() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        val offsets = mutableListOf<Triple<Long, Float, Float>>()
        val events = mutableListOf<String>()
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, type, _, _ -> events += type },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onSetScrollOffset = { node, x, y -> offsets += Triple(node, x, y) },
        )
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        host.insertChild(scroll, content, 0)
        host.setHandlers(scroll, 42L, 0)
        activity.setContentView(FrameLayout(activity).apply { addView(scroll) })
        scroll.applyFrame(0, 0, (200 * density).toInt(), (100 * density).toInt())
        content.applyFrame(0, 0, (200 * density).toInt(), (400 * density).toInt())
        val x0 = 100 * density
        val y0 = 90 * density
        val start = y0 - ViewConfiguration.get(activity).scaledTouchSlop - 4 * density
        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, x0, y0, 0)
        val begin = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_MOVE, x0, start, 0)
        val move = MotionEvent.obtain(0L, 32L, MotionEvent.ACTION_MOVE, x0, start - 60 * density, 0)
        try {
            assertFalse(scroll.onInterceptTouchEvent(down))
            assertTrue(scroll.onInterceptTouchEvent(begin))
            scroll.onTouchEvent(move)
            // The offset is told with the next frame.
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
        } finally {
            down.recycle()
            begin.recycle()
            move.recycle()
        }
        val (node, x, y) = offsets.last()
        assertEquals(42L, node)
        assertEquals(0f, x, 0f)
        assertEquals(60f, y, 1f / density)
        assertFalse("nobody listens", "scroll" in events)
    }

    @Test
    fun aListWithoutAListenerTellsTheCoreItsOffset() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        val offsets = mutableListOf<Triple<Long, Float, Float>>()
        val events = mutableListOf<String>()
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, type, _, _ -> events += type },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onSetScrollOffset = { node, x, y -> offsets += Triple(node, x, y) },
        )
        val list = BakeRecyclerList(activity)
        activity.setContentView(FrameLayout(activity).apply { addView(list) })
        host.setHandlers(list, 42L, 0)
        for (i in 0 until 5) host.insertChild(list, BakeView(activity), i)
        list.setListConfig(itemCount = 10, itemHeightDp = 36f)
        list.applyFrame(0, 0, 400, (108 * density).toInt())
        list.scrollBy(0, (150 * density).toInt())
        val (node, x, y) = offsets.last()
        assertEquals(42L, node)
        assertEquals(0f, x, 0.01f)
        assertEquals(150f, y, 1f / density)
        assertFalse("nobody listens", "scroll" in events)
    }

    @Test
    fun applyingStickyLeavesCoreChildOrderIntact() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().get()
        val host = createHost(activity)
        val parent = BakeView(activity)
        val menu = BakeView(activity)
        val sticky = BakeView(activity)
        host.insertChild(parent, sticky, 0)
        host.insertChild(parent, menu, 1)
        host.applySticky(sticky, 1, 0f, 0f, 0f, 0f, 0f, 0f, 100f, 40f, 0f, 0f, 100f, 400f)
        assertEquals(menu.z, sticky.z, 0f)
        assertSame(menu, parent.getChildAt(1))
    }

    @Test
    fun insertChildOnScrolledBakeScrollFlushesStickyFixedOffsetWithoutElevatingZ() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val host = createHost(activity)
        val density = activity.resources.displayMetrics.density
        val pageScroll = BakeScroll(activity)
        val rootContent = BakeView(activity)
        pageScroll.addView(rootContent)
        activity.setContentView(pageScroll)

        pageScroll.applyFrame(0, 0, 400, 800)
        rootContent.applyFrame(0, 0, 400, 2400)
        pageScroll.scrollToDp(0f, 250f / density, animated = false)
        assertEquals(250, pageScroll.scrollY)

        // Newly mounted fixed modal overlay: applySticky runs before insertChild
        val fixedOverlay = BakeView(activity)
        host.setVisual(fixedOverlay, Color.argb(64, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, zIndex = 0)
        host.applySticky(fixedOverlay, edgeMask = 16, 0f, 0f, 0f, 0f, 0f, 0f, 400f, 800f, 0f, 0f, 400f, 2400f)
        host.setFrame(fixedOverlay, 0f, 0f, 400f / density, 800f / density)

        assertEquals(0f, fixedOverlay.z, 0f)
        host.insertChild(rootContent, fixedOverlay, 0)
        assertEquals(250f, fixedOverlay.translationY, 0.5f)

        // Subsequent applyVisual with zIndex = 0 keeps equal Z on BakeView and BakeText
        host.setVisual(fixedOverlay, Color.argb(64, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, zIndex = 0)
        assertEquals(0f, fixedOverlay.translationZ, 0.01f)

        val stickyLabel = BakeText(activity)
        host.applySticky(stickyLabel, edgeMask = 1, 0f, 0f, 0f, 0f, 0f, 100f / density, 400f / density, 40f / density, 0f, 0f, 400f / density, 2400f / density)
        host.setVisual(stickyLabel, Color.WHITE, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, zIndex = 0)
        assertEquals(0f, stickyLabel.translationZ, 0.01f)
    }

    @Test
    fun scrollingTracksReparentedHeadersWithoutVisitingUnrelatedRows() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().get()
        val host = createHost(activity)
        val first = BakeScroll(activity)
        val second = BakeScroll(activity)
        val rows = object : FrameLayout(activity) {
            var reads = 0
            override fun getChildAt(index: Int): View? {
                reads++
                return super.getChildAt(index)
            }
        }
        repeat(100) { rows.addView(BakeView(activity)) }
        first.addView(rows)
        val header = BakeView(activity)
        val section = BakeView(activity)
        section.addView(header)
        first.addView(section)
        val density = activity.resources.displayMetrics.density
        host.setTransform(header, 0f, 3f, 1f, 1f, 0f, 50f, 50f)
        rows.reads = 0
        first.scrollTo(0, 40)
        assertEquals(3f * density, header.translationY, 0.01f)
        host.applySticky(header, 1, 0f, 0f, 0f, 0f, 0f, 0f, 100f, 20f, 0f, 0f, 100f, 500f)
        first.scrollTo(0, 80)
        assertEquals(80f + 3f * density, header.translationY, 0.01f)
        second.scrollTo(0, 50)
        host.insertChild(second, section, 0)
        assertEquals(50f + 3f * density, header.translationY, 0.01f)
        first.scrollTo(0, 120)
        assertEquals(50f + 3f * density, header.translationY, 0.01f)
        BakeStickyHelper.setSticky(header, null)
        second.scrollTo(0, 90)
        assertEquals(3f * density, header.translationY, 0.01f)
        assertEquals("Only the header's ancestors matter during scroll", 0, rows.reads)
    }

    @Test
    fun innerScrollCanReachTrailingPaddingBeyondTheLastChild() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val host = createHost(activity)
        val density = activity.resources.displayMetrics.density
        val list = BakeScroll(activity)
        val rows = BakeView(activity)
        list.addView(rows)
        list.layout(0, 0, 390, 200)
        rows.layout(14, 12, 376, 692)
        host.onScrollLimit = BakeScrollLimit { node, horizontal ->
            assertEquals(123L, node)
            if (horizontal) 0f else 504f / density
        }
        host.setHandlers(list, 123L, 0)
        list.scrollToDp(10f, 500f / density, animated = false)
        assertEquals(500, list.scrollY)
        list.scrollToDp(10f, 700f / density, animated = false)
        assertEquals(504, list.scrollY)
        assertEquals(0, list.scrollX)
    }

    @Test
    fun nestedStickyUsesOnlyTheScrollItsParentHasNotConsumed() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val host = createHost(activity)
        val density = activity.resources.displayMetrics.density
        val page = BakeScroll(activity)
        val outer = BakeView(activity)
        val inner = BakeView(activity)
        page.addView(outer)
        outer.addView(inner)
        host.applySticky(inner, 1, 30f, 0f, 0f, 0f, 0f, 70f, 400f, 30f, 0f, 50f, 400f, 300f)
        host.applySticky(outer, 1, 0f, 0f, 0f, 0f, 0f, 50f, 400f, 300f, 0f, 50f, 400f, 600f)
        for ((offset, top) in listOf(100 to 30f, 400 to 30f, 30 to 40f)) {
            BakeStickyHelper.applyStickyInScroll(page, 0, (offset * density).toInt(), 400, 300, density)
            val viewportY = 70f + (outer.translationY + inner.translationY) / density - offset
            assertEquals(top, viewportY, 0.5f)
        }
    }

    @Test
    fun nestedBakeScrollDoesNotApplyInnerOffsetToFixedDescendant() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val host = createHost(activity)
        val density = activity.resources.displayMetrics.density

        val pageScroll = BakeScroll(activity)
        val pageContent = BakeView(activity)
        val innerScroll = BakeScroll(activity)
        val innerContent = BakeView(activity)
        val innerSticky = BakeView(activity)
        val innerFixed = BakeView(activity)

        innerContent.addView(innerSticky)
        innerContent.addView(innerFixed)
        innerScroll.addView(innerContent)
        pageContent.addView(innerScroll)
        pageScroll.addView(pageContent)
        activity.setContentView(pageScroll)

        pageScroll.applyFrame(0, 0, 400, 800)
        pageContent.applyFrame(0, 0, 400, 2400)
        innerScroll.applyFrame(0, 0, 400, 400)
        innerContent.applyFrame(0, 0, 400, 1200)
        innerSticky.applyFrame(0, 0, 400, 50)
        innerFixed.applyFrame(0, 0, 400, 50)

        host.applySticky(innerSticky, edgeMask = 1, 0f, 0f, 0f, 0f, 0f, 0f, 400f / density, 50f / density, 0f, 0f, 400f / density, 1200f / density)
        host.applySticky(innerFixed, edgeMask = 16, 0f, 0f, 0f, 0f, 0f, 0f, 400f / density, 50f / density, 0f, 0f, 400f / density, 2400f / density)

        // Scroll pageScroll by 300px and innerScroll by 120px
        pageScroll.scrollToDp(0f, 300f / density, animated = false)
        innerScroll.scrollToDp(0f, 120f / density, animated = false)

        assertEquals("Inner sticky should track innerScroll", 120f, innerSticky.translationY, 0.5f)
        assertEquals("Fixed descendant inside innerScroll should pin to pageScroll", 300f, innerFixed.translationY, 0.5f)

        // Viewport resize on pageScroll refreshes sticky bottom immediately
        val bottomSticky = BakeView(activity)
        pageContent.addView(bottomSticky)
        bottomSticky.applyFrame(0, 900, 400, 950)
        host.applySticky(
            bottomSticky,
            edgeMask = 4,
            0f, 0f, 0f, 0f,
            0f, 900f / density, 400f / density, 50f / density,
            0f, 0f, 400f / density, 2400f / density,
        )
        pageScroll.applyFrame(0, 0, 400, 600)
        // scrollY = 300, vpH = 600, flowY = 900, flowH = 50 -> desiredY = 300 + 600 - 50 = 850 -> dy = -50
        assertEquals(-50f, bottomSticky.translationY, 0.5f)
    }

    @Test
    fun fixedFullViewportScrimDetectionAndDecorOuterScrimTouchRouting() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val scrim = BakeView(activity)
        val smallFixedToast = BakeView(activity)

        docRoot.addView(smallFixedToast)
        docRoot.addView(scrim)
        pageScroll.addView(docRoot)
        activity.setContentView(pageScroll)

        pageScroll.applyFrame(0, 0, 400, 800)
        docRoot.applyFrame(0, 0, 400, 800)
        smallFixedToast.applyFrame(20, 720, 380, 780)
        scrim.applyFrame(0, 0, 400, 800)

        // Small fixed dark toast should NOT match full-viewport scrim
        BakeStickyHelper.setSticky(
            smallFixedToast,
            BakeStickyConstraint(16, 0f, 0f, 0f, 0f, 0f, 0f, 360f, 60f, 0f, 0f, 400f, 800f),
        )
        smallFixedToast.applyVisual(Color.argb(180, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        assertNull(findFixedFullViewportScrim(pageScroll, 400, 800))

        // Full-viewport fixed shadcn bg-black/10 (alpha ≈ 0.10, luminance 0.0) SHOULD match
        BakeStickyHelper.setSticky(
            scrim,
            BakeStickyConstraint(16, 0f, 0f, 0f, 0f, 0f, 0f, 400f, 800f, 0f, 0f, 400f, 800f),
        )
        scrim.applyVisual(Color.argb(26, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        val match = findFixedFullViewportScrim(pageScroll, 400, 800)
        assertNotNull(match)
        assertSame(scrim, match!!.view)
        assertEquals(26, Color.alpha(match.argb))

        // BakeDecorOuterScrimView: passes through inside cutoutRect, intercepts & triggers callback outside
        val outer = BakeDecorOuterScrimView(activity)
        outer.layout(0, 0, 400, 960)
        var outerTaps = 0
        outer.update(match.argb, 0, 160, 400, 960) { outerTaps++ }

        // Inside rootRectInDecor (y = 200) -> returns false so touch reaches modal card
        val insideDown = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 200f, 200f, 0)
        assertFalse(outer.onTouchEvent(insideDown))
        insideDown.recycle()
        assertEquals(0, outerTaps)

        // Outside rootRectInDecor (ActionBar band y = 60) -> consumes DOWN + UP and invokes dismiss
        val outsideDown = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 40f, 60f, 0)
        val outsideUp = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_UP, 40f, 60f, 0)
        assertTrue(outer.onTouchEvent(outsideDown))
        assertTrue(outer.onTouchEvent(outsideUp))
        outsideDown.recycle()
        outsideUp.recycle()
        assertEquals(1, outerTaps)
    }

    /** A box without a background holds black as its colour, so the colour alone is no answer. */
    @Test
    fun onlyABackgroundThatShowsMakesAScrim() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val page = BakeScroll(activity)
        val layer = BakeView(activity)
        page.addView(layer)
        activity.setContentView(page)
        page.applyFrame(0, 0, 400, 800)
        layer.applyFrame(0, 0, 400, 800)

        layer.alpha = 0.5f
        assertNull("never had a background", findFixedFullViewportScrim(page, 400, 800))
        layer.applyVisual(Color.TRANSPARENT, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, false, 0f)
        assertNull("a transparent background", findFixedFullViewportScrim(page, 400, 800))
        layer.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, false, 0f)
        assertSame("a black background", layer, findFixedFullViewportScrim(page, 400, 800)?.view)
        layer.applyVisual(Color.TRANSPARENT, 0f, 0f, 0f, 0f, 0f, 0, 0.5f, false, 0f)
        assertNull("transparent again", findFixedFullViewportScrim(page, 400, 800))

        // A view of the app has its colour in Android's own background.
        page.removeView(layer)
        val own = View(activity)
        page.addView(own)
        own.layout(0, 0, 400, 800)
        assertNull("a view of the app without one", findFixedFullViewportScrim(page, 400, 800))
        own.setBackgroundColor(Color.argb(128, 0, 0, 0))
        assertSame("a view of the app with one", own, findFixedFullViewportScrim(page, 400, 800)?.view)
    }

    @Test
    fun animatedFixedScrimMatchesZeroAndLowAlphaDuringMotionOnly() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val opaqueBg = BakeView(activity)
        val wrapper = BakeView(activity)
        val scrim = BakeView(activity)

        wrapper.addView(scrim)
        docRoot.addView(opaqueBg)
        docRoot.addView(wrapper)
        pageScroll.addView(docRoot)
        activity.setContentView(pageScroll)

        pageScroll.applyFrame(0, 0, 400, 800)
        docRoot.applyFrame(0, 0, 400, 800)
        opaqueBg.applyFrame(0, 0, 400, 800)
        wrapper.applyFrame(0, 0, 400, 800)
        scrim.applyFrame(0, 0, 400, 800)

        // Opaque dark page background must never match as a scrim even when allowZeroAlpha=true
        opaqueBg.applyVisual(Color.BLACK, 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        assertNull(findFixedFullViewportScrim(pageScroll, 400, 800, allowZeroAlpha = true))

        // Mount fixed full-viewport dark scrim (shadcn bg-black/10 = alpha 26) starting at opacity 0 (fade-in-0)
        BakeStickyHelper.setSticky(
            scrim,
            BakeStickyConstraint(16, 0f, 0f, 0f, 0f, 0f, 0f, 400f, 800f, 0f, 0f, 400f, 800f),
        )
        assertTrue(BakeStickyHelper.hasAnyFixed())
        scrim.applyVisual(Color.argb(26, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 0f, false, 0f)

        // Idle (no active motion): 0-alpha scrim must NOT match
        assertNull(findFixedFullViewportScrim(pageScroll, 400, 800, allowZeroAlpha = false))

        // Active motion (fade-in-0 frame 0): matches with effAlpha = 0 so outer scrim stays in lockstep
        val frame0 = findFixedFullViewportScrim(pageScroll, 400, 800, allowZeroAlpha = true)
        assertNotNull(frame0)
        assertSame(scrim, frame0!!.view)
        assertEquals(0, Color.alpha(frame0.argb))

        // Active motion mid fade-in / fade-out (v.alpha = 0.3f -> effA ≈ 0.03 < 0.05): still matches smoothly
        scrim.alpha = 0.3f
        assertNull(findFixedFullViewportScrim(pageScroll, 400, 800, allowZeroAlpha = false))
        val mid = findFixedFullViewportScrim(pageScroll, 400, 800, allowZeroAlpha = true)
        assertNotNull(mid)
        assertEquals(8, Color.alpha(mid!!.argb))

        // Ancestor wrapper fading (wrapper.alpha = 0.5f, scrim.alpha = 1f, bgA = 128) -> effAlpha = 64
        scrim.applyVisual(Color.argb(128, 0, 0, 0), 0f, 0f, 0f, 0f, 0f, 0, 1f, false, 0f)
        wrapper.alpha = 0.5f
        val wrappedMid = findFixedFullViewportScrim(pageScroll, 400, 800, allowZeroAlpha = true)
        assertNotNull(wrappedMid)
        assertEquals(64, Color.alpha(wrappedMid!!.argb))

        // Clearing sticky removes it from fixed tracking
        BakeStickyHelper.setSticky(scrim, null)
    }
}
