package com.bakenative

import com.bakenative.batch.HostNodeKind
import android.app.Activity
import android.graphics.Color
import android.graphics.Insets
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.drawable.ColorDrawable
import android.os.Looper
import android.view.DisplayCutout
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.widget.EditText
import android.widget.FrameLayout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.math.abs

internal fun createPointerTestHost(
    activity: Activity,
    onEvent: (Long, String, Double, Any?) -> Unit = { _, _, _, _ -> },
): BakeViewHost = BakeViewHost(
    context = activity,
    onDispatchEvent = onEvent,
    onFireTimer = {},
    onFireRaf = { _, _ -> },
    onResolveFetch = { _, _, _, _, _ -> },
)

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HostIsolationAndPointerTest {
    @Test
    fun closingFocusedModalSurvivesBlurRestoringItToThePage() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val host = createPointerTestHost(activity)
        val page = FrameLayout(activity)
        val window = FrameLayout(activity)
        val modal = FrameLayout(activity)
        val field = EditText(activity)
        activity.setContentView(window)
        window.addView(modal)
        modal.addView(field)
        assertTrue(field.requestFocus())
        // The blur event synchronously reconciles overlays and restores the hoisted
        // modal to its logical parent while the host is removing the subtree.
        var blurs = 0
        field.setOnFocusChangeListener { _, focused ->
            if (!focused && modal.parent === window) {
                blurs++
                window.removeView(modal)
                page.addView(modal)
            }
        }
        host.removeChild(page, modal)
        assertEquals(1, blurs)
        assertEquals(0, window.childCount)
        assertEquals(0, page.childCount)
        assertEquals(null, modal.parent)
    }

    @Test
    fun queuedPressSurvivesSiblingInsertionButNotNodeAddressReuse() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().get()
        val presses = mutableListOf<Long>()
        val host = createPointerTestHost(activity) { ptr, type, _, _ -> if (type == "press") presses.add(ptr) }
        val parent = BakeView(activity)
        val registry = host.batchRegistry
        registry.createView(2, HostNodeKind.View, 0)
        val button = requireNotNull(registry.lookup(2))
        host.insertChild(parent, button, 0)
        host.setHandlers(button, 101L, 1)
        assertTrue(button.performClick())
        val target = requireNotNull(host.handlerBinding(presses.single()))

        registry.createView(3, HostNodeKind.View, 0)
        val sibling = requireNotNull(registry.lookup(3))
        host.insertChild(parent, sibling, 0)
        host.setHandlers(sibling, 102L, 1)
        host.setHandlers(button, 101L, 1 or (1 shl 7))
        assertTrue(host.handlerBinding(101L) === target)

        host.removeChild(parent, button)
        registry.releaseView(2)
        assertEquals(null, host.handlerBinding(101L))
        registry.createView(4, HostNodeKind.View, 0)
        val replacement = requireNotNull(registry.lookup(4))
        host.setHandlers(replacement, 101L, 1)
        assertFalse(host.handlerBinding(101L) === target)
        host.setHandlers(replacement, 103L, 1)
        assertEquals(null, host.handlerBinding(101L))
        host.setHandlers(replacement, 103L, 0)
        assertEquals(null, host.handlerBinding(103L))
    }

    @Test
    fun mapViewPointToAncestorPxIntoEliminatesRotationDrift() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        val card = BakeView(activity)
        content.addView(card)
        scroll.addView(content)
        activity.setContentView(scroll)

        scroll.applyFrame(0, 0, 800, 1200)
        content.applyFrame(0, 0, 800, 2000)
        card.applyFrame(50, 100, 330, 460)

        val density = activity.resources.displayMetrics.density
        scroll.scrollToDp(0f, 40f / density, animated = false)

        card.pivotX = 140f
        card.pivotY = 180f
        card.translationX = 100f
        card.translationY = -12f

        for (angle in floatArrayOf(-20f, 0f, 15f, 30f)) {
            card.rotation = angle

            // Sanity check: confirm card.matrix actually reflects the rotation/translation in Robolectric.
            val inv = Matrix()
            assertTrue("card.matrix must be invertible", card.matrix.invert(inv))

            // Simulate a finger at unrotated root-space (rootX, rootY) far from pivotY
            // (where the old loc + localXY formula suffered +fingerY * sin(theta) drift).
            val targetRootX = 290f
            val targetRootY = 380f
            val localPts = floatArrayOf(
                targetRootX + scroll.scrollX - card.left,
                targetRootY + scroll.scrollY - card.top,
            )
            inv.mapPoints(localPts)

            val mapped = FloatArray(2)
            assertTrue(mapViewPointToAncestorPxInto(card, scroll, localPts[0], localPts[1], mapped))
            val (mappedX, mappedY) = mapped
            assertTrue(
                "angle=$angle expected x=$targetRootX got $mappedX (diff=${abs(mappedX - targetRootX)})",
                abs(mappedX - targetRootX) < 0.1f,
            )
            assertTrue(
                "angle=$angle expected y=$targetRootY got $mappedY (diff=${abs(mappedY - targetRootY)})",
                abs(mappedY - targetRootY) < 0.1f,
            )
        }
    }

    @Test
    fun pointerMoveAndCancelEmitAllActivePointersRelativeToInsetViewport() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val events = ArrayList<Triple<String, Double, Map<*, *>>>()
        val host = createPointerTestHost(activity) { _, type, payload, extra ->
            if (extra is Map<*, *>) events.add(Triple(type, payload, extra))
        }
        val density = activity.resources.displayMetrics.density

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val card = BakeView(activity)
        docRoot.addView(card)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        // Simulate safe-area inset on pageScroll (left=48, top=80)
        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(48, 80, 1032, 2340)
        docRoot.applyFrame(0, 0, 984, 2260)
        card.applyFrame(20, 40, 300, 400)
        card.pivotX = 140f
        card.pivotY = 180f
        card.translationX = 100f
        card.rotation = 15f

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { pageScroll.scrollX to pageScroll.scrollY }
        host.setHandlers(card, 901L, 1 shl 7) // HANDLER_POINTER

        val inv = Matrix()
        assertTrue(card.matrix.invert(inv))
        val p0Root = floatArrayOf(180f, 220f)
        val p1Root = floatArrayOf(260f, 340f)
        val p0Local = floatArrayOf(p0Root[0] - card.left, p0Root[1] - card.top).also { inv.mapPoints(it) }
        val p1Local = floatArrayOf(p1Root[0] - card.left, p1Root[1] - card.top).also { inv.mapPoints(it) }

        val props = arrayOf(
            MotionEvent.PointerProperties().apply { id = 10; toolType = MotionEvent.TOOL_TYPE_FINGER },
            MotionEvent.PointerProperties().apply { id = 20; toolType = MotionEvent.TOOL_TYPE_FINGER },
        )
        val coords = arrayOf(
            MotionEvent.PointerCoords().apply { x = p0Local[0]; y = p0Local[1]; pressure = 1f; size = 1f },
            MotionEvent.PointerCoords().apply { x = p1Local[0]; y = p1Local[1]; pressure = 1f; size = 1f },
        )
        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, p0Local[0] - 4f, p0Local[1] - 4f, 0)
        val move = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_MOVE, 2, props, coords, 0, 0, 1f, 1f, 0, 0, 0, 0)
        try {
            card.dispatchTouchEvent(down)
            events.clear()
            card.dispatchTouchEvent(move)
        } finally {
            down.recycle()
            move.recycle()
        }

        assertEquals(2, events.size)
        assertEquals("pointermove", events[0].first)
        assertEquals(10, (events[0].third["pointerId"] as Number).toInt())
        assertEquals(p0Root[0] / density, (events[0].third["clientX"] as Number).toFloat(), 0.15f)
        assertEquals(p0Root[1] / density, (events[0].third["clientY"] as Number).toFloat(), 0.15f)

        assertEquals("pointermove", events[1].first)
        assertEquals(20, (events[1].third["pointerId"] as Number).toInt())
        assertEquals(p1Root[0] / density, (events[1].third["clientX"] as Number).toFloat(), 0.15f)
        assertEquals(p1Root[1] / density, (events[1].third["clientY"] as Number).toFloat(), 0.15f)
    }

    @Test
    fun rootViewSafeAreaProtectionDefaultVsOptInEdgeToEdge() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        try {
            activity.setContentView(root)
            root.measure(
                android.view.View.MeasureSpec.makeMeasureSpec(1080, android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(2400, android.view.View.MeasureSpec.EXACTLY),
            )
            root.layout(0, 0, 1080, 2400)

            assertFalse("ignoresSafeArea must default to false", root.ignoresSafeArea)

            val cutout = DisplayCutout(
                Insets.of(48, 80, 96, 0),
                Rect(0, 0, 48, 2400),
                Rect(0, 0, 1080, 80),
                Rect(1080 - 96, 0, 1080, 2400),
                null,
            )
            val insets = WindowInsets.Builder()
                .setInsets(WindowInsets.Type.systemBars(), Insets.of(0, 80, 0, 60))
                .setInsets(WindowInsets.Type.displayCutout(), Insets.of(48, 80, 96, 0))
                .setDisplayCutout(cutout)
                .setVisible(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(), true)
                .build()
            root.dispatchApplyWindowInsets(insets)

            // Protected default: pageScrollView inset on all 4 edges, CSS env insets reported as 0dp.
            assertEquals(48, root.pageScrollView.left)
            assertEquals(80, root.pageScrollView.top)
            assertEquals(1080 - 96, root.pageScrollView.right)
            assertEquals(2400 - 60, root.pageScrollView.bottom)

            val protectedInsetsDp = root.effectiveInsetDpForTest
            assertEquals(0f, protectedInsetsDp[0], 0.01f)
            assertEquals(0f, protectedInsetsDp[1], 0.01f)
            assertEquals(0f, protectedInsetsDp[2], 0.01f)
            assertEquals(0f, protectedInsetsDp[3], 0.01f)

            val (vpWProtected, vpHProtected) = root.viewportDpForTest
            assertEquals((1080 - 48 - 96) / density, vpWProtected, 0.1f)
            assertEquals((2400 - 80 - 60) / density, vpHProtected, 0.1f)

            // Opt-in edge-to-edge: full-bleed viewport + CSS env(safe-area-inset-*) synced from WindowInsets.
            root.ignoresSafeArea = true
            assertEquals(0, root.pageScrollView.left)
            assertEquals(0, root.pageScrollView.top)
            assertEquals(1080, root.pageScrollView.right)
            assertEquals(2400, root.pageScrollView.bottom)

            val edgeInsetsDp = root.effectiveInsetDpForTest
            assertEquals(80f / density, edgeInsetsDp[0], 0.01f)
            assertEquals(96f / density, edgeInsetsDp[1], 0.01f)
            assertEquals(60f / density, edgeInsetsDp[2], 0.01f)
            assertEquals(48f / density, edgeInsetsDp[3], 0.01f)

            val (vpWEdge, vpHEdge) = root.viewportDpForTest
            assertEquals(1080f / density, vpWEdge, 0.1f)
            assertEquals(2400f / density, vpHEdge, 0.1f)

            // Consumed insets (host already padded container): zero double-insetting when protected.
            root.ignoresSafeArea = false
            root.dispatchApplyWindowInsets(WindowInsets.CONSUMED)
            assertEquals(0, root.pageScrollView.left)
            assertEquals(0, root.pageScrollView.top)
            assertEquals(1080, root.pageScrollView.right)
            assertEquals(2400, root.pageScrollView.bottom)
        } finally {
            root.destroy()
        }
    }

    @Test
    fun darkThemeScreenIsolationDoesNotMutateHostWindowByDefaultAndRestoresOnDetach() {
        val controller = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible()
        val activity = controller.get()
        activity.actionBar?.hide()
        val win = activity.window
        val originalDecorBg = ColorDrawable(Color.WHITE)
        win.decorView.background = originalDecorBg
        @Suppress("DEPRECATION")
        win.statusBarColor = Color.LTGRAY
        @Suppress("DEPRECATION")
        win.navigationBarColor = Color.LTGRAY

        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val container = FrameLayout(activity)
        container.addView(root)
        activity.setContentView(container)

        assertFalse("syncsHostWindowChrome must default to false", root.syncsHostWindowChrome)

        val darkBg = Color.parseColor("#0B1120")
        root.syncSystemBarsToPageBackground(darkBg)

        // Root view & scroll view paint dark, while host Activity window remains completely untouched.
        assertEquals(darkBg, (root.background as ColorDrawable).color)
        assertEquals(darkBg, (root.pageScrollView.background as ColorDrawable).color)
        assertEquals(Color.WHITE, (win.decorView.background as ColorDrawable).color)
        @Suppress("DEPRECATION")
        assertEquals(Color.LTGRAY, win.statusBarColor)
        @Suppress("DEPRECATION")
        assertEquals(Color.LTGRAY, win.navigationBarColor)

        // Opt-in window chrome syncing mutates host window while attached...
        root.syncsHostWindowChrome = true
        assertEquals(darkBg, (win.decorView.background as ColorDrawable).color)
        @Suppress("DEPRECATION")
        assertEquals(darkBg, win.statusBarColor)
        @Suppress("DEPRECATION")
        assertEquals(darkBg, win.navigationBarColor)

        // ...and unconditionally restores prior host window state on detach / destroy!
        container.removeView(root)
        assertEquals(Color.WHITE, (win.decorView.background as ColorDrawable).color)
        @Suppress("DEPRECATION")
        assertEquals(Color.LTGRAY, win.statusBarColor)
        @Suppress("DEPRECATION")
        assertEquals(Color.LTGRAY, win.navigationBarColor)
    }

    @Test
    fun pageScrollKeepsItsListenerAndOnlyLocalPointerHandlersReceiveTouches() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createPointerTestHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val inner = BakeScroll(activity)
        val innerContent = BakeView(activity)
        val card = BakeView(activity)
        val button = BakeView(activity)
        innerContent.addView(button)
        inner.addView(innerContent)
        docRoot.addView(inner)
        docRoot.addView(card)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)
        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 4000)
        inner.applyFrame(0, 0, 1080, 600)
        innerContent.applyFrame(0, 0, 1080, 1200)
        button.applyFrame(100, 100, 300, 200)
        card.applyFrame(0, 800, 500, 1100)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { pageScroll.scrollX to pageScroll.scrollY }
        host.setHandlers(card, 901L, 1 shl 7) // HANDLER_POINTER
        host.setHandlers(button, 902L, 1 shl 0) // HANDLER_PRESS (a click consumer)
        var rootScrolls = 0
        pageScroll.setScrollDetailHandler { _, _, _ -> rootScrolls++ }
        host.setHandlers(pageScroll, 900L, 1 shl 7)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        var time = 100L
        fun press(x: Float, y: Float) {
            events.clear()
            time += 100
            // Raw coordinates on the screen, local ones in the root container (as a window sends it).
            val down = MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x + loc[0], y + loc[1], 0)
            down.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(down)
            } finally {
                down.recycle()
            }
            val up = MotionEvent.obtain(time, time + 10, MotionEvent.ACTION_UP, x + loc[0], y + loc[1], 0)
            up.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(up)
            } finally {
                up.recycle()
            }
        }

        press(700f, 300f) // on the inner ScrollView, which consumed it
        assertEquals(emptyList<Pair<Long, String>>(), events)
        press(200f, 150f) // on a button (a click consumer)
        assertEquals(emptyList<Pair<Long, String>>(), events.filter { it.second == "pointerdown" })
        press(700f, 2000f) // on the page's empty space
        assertEquals(emptyList<Pair<Long, String>>(), events)
        // Under a view with pointer handlers: that view's press, not sent again to the root.
        press(200f, 900f)
        assertEquals(listOf(901L to "pointerdown", 901L to "pointerup"), events)
        // The page root keeps the root view's scroll handler (setHandlers does not replace it).
        pageScroll.scrollToDp(0f, 50f, animated = false)
        assertTrue("the root view still hears the page scroll", rootScrolls > 0)
        // Clearing the root mask must also leave the ScrollView alone.
        host.setHandlers(pageScroll, 900L, 0)
        press(700f, 2000f)
        assertEquals(emptyList<Pair<Long, String>>(), events)
    }

    /**
     * A tap outside the focused field blurs it and closes the keyboard, as in a mobile browser,
     * unless the page prevented the press's pointerdown default: then the field keeps the focus, so
     * a button that calls KeyboardController.setFocusTo('next') with no field after it leaves the
     * field and its keyboard as they were (api-keyboard-controller's example).
     */
    @Test
    fun aTapWhosePointerDownIsPreventedKeepsTheFocusedField() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        activity.setContentView(root)
        root.measure(
            android.view.View.MeasureSpec.makeMeasureSpec(1080, android.view.View.MeasureSpec.EXACTLY),
            android.view.View.MeasureSpec.makeMeasureSpec(2400, android.view.View.MeasureSpec.EXACTLY),
        )
        root.layout(0, 0, 1080, 2400)
        val page = BakeView(activity)
        val field = BakeTextInput(activity)
        val button = BakeView(activity)
        page.addView(field)
        page.addView(button)
        root.pageScrollView.addView(page)
        page.applyFrame(0, 0, 1080, 2400)
        field.applyFrame(40, 400, 1040, 520) // left, top, right, bottom
        button.applyFrame(40, 100, 340, 220)
        shadowOf(Looper.getMainLooper()).idle()

        var prevent = true
        val downs = ArrayList<Long>()
        root.host.onDispatchEventFlags = { node, type, _, _ ->
            if (type == "pointerdown") downs.add(node)
            if (type == "pointerdown" && prevent) 2 else 0
        }
        root.host.setHandlers(button, 77L, (1 shl 7) or (1 shl 0)) // HANDLER_POINTER | HANDLER_PRESS

        fun placeOfButton() = android.graphics.Rect(0, 0, button.width, button.height).also {
            root.offsetDescendantRectToMyCoords(button, it)
        }

        var time = 1000L
        fun tapButton() {
            // The button's middle, where the root shows it now.
            val place = placeOfButton()
            val x = place.exactCenterX()
            val y = place.exactCenterY()
            time += 100
            for ((action, t) in listOf(MotionEvent.ACTION_DOWN to time, MotionEvent.ACTION_UP to time + 10)) {
                val ev = MotionEvent.obtain(time, t, action, x, y, 0)
                try {
                    root.dispatchTouchEvent(ev)
                } finally {
                    ev.recycle()
                }
            }
            shadowOf(Looper.getMainLooper()).idle()
        }

        // The window is lower than the page: the field is cut off at its end, so the focus scrolls to it.
        val port = root.pageScrollView
        val first = placeOfButton()
        println("page ${port.height} high, scroll ${port.scrollY}, field ${field.top}..${field.bottom}, button $first")
        assertTrue("the field ends at ${field.bottom}, the page at ${port.height}", field.bottom > port.height)
        assertEquals(0, port.scrollY)
        assertTrue(field.requestFocus())
        tapButton()
        assertEquals("the button heard its pointerdown", listOf(77L), downs)
        println("after the focus: scroll ${port.scrollY}, button ${placeOfButton()}, its first middle was at ${first.centerY()}")
        assertTrue("the focus scrolled the page", port.scrollY > 0)
        assertFalse("the button is not at its first place", placeOfButton().contains(first.centerX(), first.centerY()))
        assertTrue("a prevented pointerdown keeps the field's focus", field.hasFocus())

        // Calibration: without preventDefault the tap outside blurs the field.
        prevent = false
        tapButton()
        assertEquals(listOf(77L, 77L), downs)
        assertFalse("a tap outside blurs the field", field.hasFocus())
    }

    /**
     * A hovering mouse is reported over the nearest node with pointer handlers under it
     * (`pointerover`, 0: none) only when that changes, each time followed by a `pointermove` to it;
     * moving within one node reports nothing new, and an exit inside the root (a button press) is
     * not a leave. A mouse press reports as pointer 1, a "mouse".
     */
    @Test
    fun hoverReportsThePointerNodeUnderTheMouseOnlyWhenItChanges() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val events = ArrayList<String>()
        val payloads = ArrayList<Map<*, *>>()
        val host = createPointerTestHost(activity) { node, type, _, extra ->
            events.add("$type@$node")
            if (extra is Map<*, *>) payloads.add(extra)
        }
        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val outer = BakeView(activity)
        val inner = BakeView(activity)
        outer.addView(inner)
        docRoot.addView(outer)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)
        rootContainer.layout(0, 0, 1000, 2000)
        pageScroll.applyFrame(0, 0, 1000, 2000)
        docRoot.applyFrame(0, 0, 1000, 2000)
        outer.applyFrame(100, 100, 500, 500)
        inner.applyFrame(50, 50, 250, 250)
        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(outer, 11L, 1 shl 7)
        host.setHandlers(inner, 22L, 1 shl 7)

        fun hover(action: Int, x: Float, y: Float) {
            val ev = MotionEvent.obtain(0L, 0L, action, x, y, 0)
            try {
                host.routeHover(ev, 1000, 2000)
            } finally {
                ev.recycle()
            }
        }
        fun take(): List<String> = events.toList().also { events.clear() }

        hover(MotionEvent.ACTION_HOVER_ENTER, 120f, 120f)
        assertEquals(listOf("pointerover@11", "pointermove@11"), take())
        hover(MotionEvent.ACTION_HOVER_MOVE, 200f, 200f)
        assertEquals(listOf("pointerover@22", "pointermove@22"), take())
        hover(MotionEvent.ACTION_HOVER_MOVE, 210f, 220f)
        hover(MotionEvent.ACTION_HOVER_MOVE, 230f, 240f)
        assertEquals(listOf("pointermove@22", "pointermove@22"), take())
        // An exit inside the root view is a press, not a leave.
        hover(MotionEvent.ACTION_HOVER_EXIT, 230f, 240f)
        assertEquals(emptyList<String>(), take())
        hover(MotionEvent.ACTION_HOVER_MOVE, 900f, 1900f)
        assertEquals(listOf("pointerover@0"), take())
        hover(MotionEvent.ACTION_HOVER_MOVE, 200f, 200f)
        assertEquals(listOf("pointerover@22", "pointermove@22"), take())
        hover(MotionEvent.ACTION_HOVER_EXIT, -1f, 200f)
        assertEquals(listOf("pointerover@0"), take())
        val last = payloads.last()
        assertEquals(1, (last["pointerId"] as Number).toInt())
        assertEquals("mouse", last["pointerType"])
        assertEquals(0, (last["buttons"] as Number).toInt())
    }

    @Test
    fun touchHoverAndModalAgreeInWindowCoordinatesOnOffsetRootWithOpaqueHeader() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        val received = ArrayList<Triple<Long, String, Map<*, *>>>()
        val host = createPointerTestHost(activity) { node, type, _, extra ->
            if (extra is Map<*, *>) received.add(Triple(node, type, extra))
        }
        // Offset root card at window (24dp, 130dp) with an opaque 56dp header inside rootContainer:
        // pageScroll sits at top = 56dp inside rootContainer -> window origin (24dp, 186dp).
        val headerPx = (56f * density).toInt()
        val rootContainer = FrameLayout(activity)
        val header = BakeView(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val pageTarget = BakeView(activity)
        docRoot.addView(pageTarget)
        pageScroll.addView(docRoot)
        rootContainer.addView(header)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)
        rootContainer.layout(0, 0, (320f * density).toInt(), (316f * density).toInt())
        header.applyFrame(0, 0, (320f * density).toInt(), headerPx)
        pageScroll.applyFrame(0, headerPx, (320f * density).toInt(), (316f * density).toInt())
        docRoot.applyFrame(0, 0, (320f * density).toInt(), (260f * density).toInt())
        pageTarget.applyFrame((16f * density).toInt(), (20f * density).toInt(), (136f * density).toInt(), (64f * density).toInt())

        // Hoisted full-window modal container at (0, 0) with cover placed at window (40dp, 206dp).
        val modalContainer = FrameLayout(activity)
        val modalTarget = BakeView(activity)
        modalContainer.addView(modalTarget)
        modalContainer.layout(0, 0, (390f * density).toInt(), (844f * density).toInt())
        modalTarget.applyFrame((40f * density).toInt(), (206f * density).toInt(), (160f * density).toInt(), (250f * density).toInt())

        // Fixed element hoisted to rootContainer at window (40dp, 206dp) (same visual box on scrolled page).
        val fixedTarget = BakeView(activity)
        rootContainer.addView(fixedTarget)
        fixedTarget.applyFrame((16f * density).toInt(), ((56f + 20f) * density).toInt(), (136f * density).toInt(), (120f * density).toInt())

        var originXDp = 24f
        var originYDp = 186f
        host.rootViewProvider = { pageScroll }
        host.modalContainerProvider = { modalContainer }
        host.rootScrollProvider = { (4f * density).toInt() to (12f * density).toInt() }
        host.readRootWindowOriginInto = { out ->
            out[0] = originXDp
            out[1] = originYDp
        }
        host.setHandlers(pageTarget, 101L, 1 shl 7)
        host.setHandlers(modalTarget, 202L, 1 shl 7)
        host.setHandlers(fixedTarget, 303L, 1 shl 7)

        // 1. Page touch at local (+15dp, +18dp) inside pageTarget -> window (55dp, 224dp).
        val pageDown = MotionEvent.obtain(0L, 10L, MotionEvent.ACTION_DOWN, 15f * density, 18f * density, 0)
        try {
            pageTarget.dispatchTouchEvent(pageDown)
        } finally {
            pageDown.recycle()
        }
        val pageTouchPayload = received.last { it.first == 101L && it.second == "pointerdown" }.third
        assertEquals(55.0, (pageTouchPayload["clientX"] as Number).toDouble(), 0.05)
        assertEquals(224.0, (pageTouchPayload["clientY"] as Number).toDouble(), 0.05)
        assertEquals(59.0, (pageTouchPayload["pageX"] as Number).toDouble(), 0.05)
        assertEquals(236.0, (pageTouchPayload["pageY"] as Number).toDouble(), 0.05)

        // 2. Translating the Brownfield parent mid-drag (no layout pass!) shifts live rootOriginYDp
        //    186 -> 150 while finger moves to local (15dp, 28dp) -> clientY must read live origin (150 + 20 + 28 = 198dp).
        originYDp = 150f
        val pageMove = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_MOVE, 15f * density, 28f * density, 0)
        try {
            pageTarget.dispatchTouchEvent(pageMove)
        } finally {
            pageMove.recycle()
        }
        val pageMovePayload = received.last { it.first == 101L && it.second == "pointermove" }.third
        assertEquals(55.0, (pageMovePayload["clientX"] as Number).toDouble(), 0.05)
        assertEquals(198.0, (pageMovePayload["clientY"] as Number).toDouble(), 0.05)
        // Live getBoundingClientRect().top is now 150 + 20 = 170dp -> drag offset clientY - rect.top == 28dp!
        assertEquals(28.0, (pageMovePayload["clientY"] as Number).toDouble() - (originYDp + 20f), 0.05)
        originYDp = 186f

        // 3. Page hover at the same window point (in rootContainer coords: x=31dp, y=56dp+38dp=94dp).
        //    Move fixedTarget out of the way so hover hits pageTarget.
        fixedTarget.visibility = View.GONE
        val pageHover = MotionEvent.obtain(0L, 20L, MotionEvent.ACTION_HOVER_ENTER, 31f * density, (56f + 38f) * density, 0)
        try {
            host.routeHover(pageHover, rootContainer.width, rootContainer.height)
        } finally {
            pageHover.recycle()
        }
        val pageHoverPayload = received.last { it.first == 101L && it.second == "pointermove" }.third
        assertEquals(55.0, (pageHoverPayload["clientX"] as Number).toDouble(), 0.05)
        assertEquals(224.0, (pageHoverPayload["clientY"] as Number).toDouble(), 0.05)
        assertEquals(59.0, (pageHoverPayload["pageX"] as Number).toDouble(), 0.05)
        assertEquals(236.0, (pageHoverPayload["pageY"] as Number).toDouble(), 0.05)

        // 4. Fixed element touch on scrolled page also adds root scroll (4dp, 12dp) to pageX/pageY.
        fixedTarget.visibility = View.VISIBLE
        val fixedDown = MotionEvent.obtain(0L, 25L, MotionEvent.ACTION_DOWN, 15f * density, 18f * density, 0)
        try {
            fixedTarget.dispatchTouchEvent(fixedDown)
        } finally {
            fixedDown.recycle()
        }
        val fixedTouchPayload = received.last { it.first == 303L && it.second == "pointerdown" }.third
        assertEquals(
            (fixedTouchPayload["clientX"] as Number).toDouble() + 4.0,
            (fixedTouchPayload["pageX"] as Number).toDouble(),
            0.05,
        )
        assertEquals(
            (fixedTouchPayload["clientY"] as Number).toDouble() + 12.0,
            (fixedTouchPayload["pageY"] as Number).toDouble(),
            0.05,
        )

        // 5. Hoisted modal touch at local (+15dp, +18dp) inside modalTarget -> window (55dp, 224dp)
        //    AND per CSSOM View pageX/Y adds root scroll (4dp, 12dp) -> (59dp, 236dp).
        val modalDown = MotionEvent.obtain(0L, 30L, MotionEvent.ACTION_DOWN, 15f * density, 18f * density, 0)
        try {
            modalTarget.dispatchTouchEvent(modalDown)
        } finally {
            modalDown.recycle()
        }
        val modalTouchPayload = received.last { it.first == 202L && it.second == "pointerdown" }.third
        assertEquals(55.0, (modalTouchPayload["clientX"] as Number).toDouble(), 0.05)
        assertEquals(224.0, (modalTouchPayload["clientY"] as Number).toDouble(), 0.05)
        assertEquals(59.0, (modalTouchPayload["pageX"] as Number).toDouble(), 0.05)
        assertEquals(236.0, (modalTouchPayload["pageY"] as Number).toDouble(), 0.05)

        // 6. Hoisted modal hover via merged routeHover agrees 1:1 with modal touch & page touch/hover.
        val modalHover = MotionEvent.obtain(0L, 40L, MotionEvent.ACTION_HOVER_ENTER, 55f * density, 224f * density, 0)
        try {
            host.routeHover(modalHover, modalContainer.width, modalContainer.height, modalContainer)
        } finally {
            modalHover.recycle()
        }
        val modalHoverPayload = received.last { it.first == 202L && it.second == "pointermove" }.third
        assertEquals(55.0, (modalHoverPayload["clientX"] as Number).toDouble(), 0.05)
        assertEquals(224.0, (modalHoverPayload["clientY"] as Number).toDouble(), 0.05)
        assertEquals(59.0, (modalHoverPayload["pageX"] as Number).toDouble(), 0.05)
        assertEquals(236.0, (modalHoverPayload["pageY"] as Number).toDouble(), 0.05)
    }

    /** The top view of an OS window whose top-left corner is at `(screenX, screenY)` on the screen. */
    private class WindowAt(activity: Activity, val screenX: Int, val screenY: Int) : FrameLayout(activity) {
        override fun isAttachedToWindow(): Boolean = true
        override fun getLocationOnScreen(outLocation: IntArray) {
            outLocation[0] = screenX
            outLocation[1] = screenY
        }
    }

    /**
     * A sheet dialog's window starts neither at the screen's origin nor at the activity window's
     * (here a split-screen activity at y = 1000dp). A touch in it reports activity-window
     * coordinates: the same as a page touch at the same screen point, not dialog-local ones.
     */
    @Test
    fun touchInOffsetDialogWindowReportsActivityWindowCoordinates() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        fun px(dp: Float): Int = (dp * density).toInt()
        val received = HashMap<Long, Map<*, *>>()
        val host = createPointerTestHost(activity) { node, type, _, extra ->
            if (type == "pointerdown" && extra is Map<*, *>) received[node] = extra
        }
        // The page starts at (24dp, 186dp) in the activity window.
        val page = WindowAt(activity, px(24f), px(1000f + 186f))
        val pageTarget = BakeView(activity)
        page.addView(pageTarget)
        page.layout(0, 0, px(320f), px(600f))
        pageTarget.applyFrame(0, 0, px(320f), px(600f))
        host.rootViewProvider = { page }
        host.rootScrollProvider = { px(4f) to px(12f) }
        host.readRootWindowOriginInto = { out ->
            out[0] = 24f
            out[1] = 186f
        }
        host.setHandlers(pageTarget, 11L, 1 shl 7)

        fun down(view: View, xDp: Float, yDp: Float) {
            val ev = MotionEvent.obtain(0L, 10L, MotionEvent.ACTION_DOWN, xDp * density, yDp * density, 0)
            try {
                view.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }
        fun value(node: Long, key: String): Double = (received.getValue(node)[key] as Number).toDouble()

        // The dialog window at (8dp, 500dp) in the activity window, then at its origin.
        for ((node, dialogX, dialogY) in listOf(Triple(22L, 8f, 500f), Triple(33L, 0f, 0f))) {
            val dialog = WindowAt(activity, px(dialogX), px(1000f + dialogY))
            val target = BakeView(activity)
            dialog.addView(target)
            dialog.layout(0, 0, px(320f), px(300f))
            target.applyFrame(px(16f), px(20f), px(136f), px(64f))
            host.setHandlers(target, node, 1 shl 7)
            down(target, 15f, 18f)
            assertEquals(dialogX + 31.0, value(node, "clientX"), 0.05)
            assertEquals(dialogY + 38.0, value(node, "clientY"), 0.05)
            assertEquals(dialogX + 35.0, value(node, "pageX"), 0.05)
            assertEquals(dialogY + 50.0, value(node, "pageY"), 0.05)
        }

        // The page touch at the first dialog touch's screen point reports the same coordinates.
        down(pageTarget, 39f - 24f, 538f - 186f)
        assertEquals(value(22L, "clientX"), value(11L, "clientX"), 0.05)
        assertEquals(value(22L, "clientY"), value(11L, "clientY"), 0.05)
    }

    /**
     * A mouse wheel sends a cancelable `wheel` to the nearest view with `wheel` listeners under it
     * (CSS pixels, DOM signs: a wheel turned down is a positive deltaY), and whether a listener
     * prevented it decides whether the scroll happens. A wheel over no listening view sends none.
     */
    @Test
    fun wheelReachesTheNearestListenerAndItsPreventDefaultCancelsTheScroll() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val density = activity.resources.displayMetrics.density
        val sent = ArrayList<Pair<Long, Map<*, *>>>()
        var flags = 3
        val host = createPointerTestHost(activity)
        host.onDispatchEventFlags = { node, type, _, extra ->
            if (type == "wheel" && extra is Map<*, *>) sent.add(node to extra)
            flags
        }
        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val bar = BakeView(activity)
        val other = BakeView(activity)
        docRoot.addView(bar)
        docRoot.addView(other)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)
        rootContainer.layout(0, 0, 1000, 2000)
        pageScroll.applyFrame(0, 0, 1000, 2000)
        docRoot.applyFrame(0, 0, 1000, 2000)
        bar.applyFrame(0, 0, 200, 200)
        other.applyFrame(0, 300, 200, 500)
        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(bar, 33L, 1 shl 17)
        host.setHandlers(other, 44L, 1 shl 7)

        fun wheel(x: Float, y: Float, v: Float): Boolean {
            val props = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_MOUSE })
            val coords = arrayOf(MotionEvent.PointerCoords().apply { this.x = x; this.y = y; setAxisValue(MotionEvent.AXIS_VSCROLL, v) })
            val ev = MotionEvent.obtain(0L, 5L, MotionEvent.ACTION_SCROLL, 1, props, coords, 0, 0, 1f, 1f, 0, 0, android.view.InputDevice.SOURCE_MOUSE, 0)
            try {
                return host.routeWheel(ev, 64f, 64f)
            } finally {
                ev.recycle()
            }
        }
        assertTrue("prevented: the scroll does not happen", wheel(100f, 100f, -1f))
        assertEquals(1, sent.size)
        assertEquals(33L, sent[0].first)
        assertEquals(64.0 / density, (sent[0].second["deltaY"] as Number).toDouble(), 0.01)
        assertEquals(0.0, (sent[0].second["deltaX"] as Number).toDouble(), 0.01)
        assertEquals(true, sent[0].second["cancelable"])
        flags = 1
        assertFalse("not prevented: the views scroll", wheel(100f, 100f, 1f))
        assertEquals(-64.0 / density, (sent[1].second["deltaY"] as Number).toDouble(), 0.01)
        assertFalse(wheel(100f, 400f, 1f))
        assertEquals("no listener under the wheel", 2, sent.size)
    }

    @Test
    fun layoutDumpPreservesCoreRotationAabbAndClippedZeroLineCount() {
        // Core rotates the 4x24 grip about its center before Android enriches the dump.
        val raw = """{"nodes":[{"node_ptr":1,"rect":[268.5,4366,24,4],"lines":0}]}"""
        val dump = enrichLayoutDumpJson(raw) { _, _ ->
            DumpNodeViewMetrics(onScreen = true)
        }
        val node = JSONObject(dump).getJSONArray("nodes").getJSONObject(0)
        val rect = node.getJSONArray("rect")
        assertEquals(268.5, rect.getDouble(0), 0.0)
        assertEquals(4366.0, rect.getDouble(1), 0.0)
        assertEquals(24.0, rect.getDouble(2), 0.0)
        assertEquals(4.0, rect.getDouble(3), 0.0)
        assertEquals(0, node.getInt("lines"))
    }

    /**
     * `apply_tree` calls `set_transform` before `set_sticky` for `position: fixed` boxes with
     * `-translate-x-1/2 -translate-y-1/2` (e.g. centered shadcn Dialog). `BakeStickyHelper` must
     * preserve the base translation when `setSticky` subsequently attaches a fixed constraint.
     */
    @Test
    fun fixedViewPreservesBaseTransformWhenSetStickyFollowsSetBaseTransform() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val dialog = BakeView(activity)
        docRoot.addView(dialog)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)
        rootContainer.layout(0, 0, 780, 1688)
        pageScroll.applyFrame(0, 0, 780, 1688)
        docRoot.applyFrame(0, 0, 780, 1688)
        dialog.applyFrame(390, 844, 390 + 716, 844 + 362)

        BakeStickyHelper.applyBaseTransform(dialog, -358f, -181f, 1f, 1f, 0f, 50f, 50f)
        BakeStickyHelper.setSticky(
            dialog,
            BakeStickyConstraint(
                edgeMask = 16,
                insetTop = 0f,
                insetRight = 0f,
                insetBottom = 0f,
                insetLeft = 0f,
                flowX = 195f,
                flowY = 422f,
                flowW = 358f,
                flowH = 181f,
                limitX = 0f,
                limitY = 0f,
                limitW = 390f,
                limitH = 844f,
            ),
        )
        assertEquals(-358f, dialog.translationX, 0.01f)
        assertEquals(-181f, dialog.translationY, 0.01f)
    }
}
