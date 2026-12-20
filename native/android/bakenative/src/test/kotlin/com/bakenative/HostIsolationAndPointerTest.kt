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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HostIsolationAndPointerTest {
    private fun createHost(
        activity: Activity,
        onEvent: (Long, String, Double, Any?) -> Unit = { _, _, _, _ -> },
    ): BakeViewHost = BakeViewHost(
        context = activity,
        onDispatchEvent = onEvent,
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Test
    fun closingFocusedModalSurvivesBlurRestoringItToThePage() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val host = createHost(activity)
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
        val host = createHost(activity) { ptr, type, _, _ -> if (type == "press") presses.add(ptr) }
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
    fun mapViewTouchToRootPxEliminatesRotationDrift() {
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

            val (mappedX, mappedY) = mapViewTouchToRootPx(card, scroll, localPts[0], localPts[1])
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
        val host = createHost(activity) { _, type, payload, extra ->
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

    // The document's pointerdown (the page root's node has pointer handlers): a press the page's
    // elements did not send reaches the root's node, after the elements had it, wherever it lands
    // on the page: on a ScrollView that consumed it, on a button, on text. A press under a view
    // with pointer handlers is that view's; the root takes no OnTouchListener (it would stop the
    // page from scrolling).
    @Test
    fun pagePointerDownReachesTheRootNodeWhenNoElementSendsIt() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createHost(activity) { node, type, _, _ -> events.add(node to type) }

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
        host.setHandlers(pageScroll, 900L, 1 shl 7) // the root: the document listens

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
                // As BakeNativeRootView: the children first, then the page root's node.
                rootContainer.dispatchTouchEvent(down)
                host.routePagePointerDown(down)
            } finally {
                down.recycle()
            }
            val up = MotionEvent.obtain(time, time + 10, MotionEvent.ACTION_UP, x + loc[0], y + loc[1], 0)
            up.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(up)
                host.routePagePointerDown(up)
            } finally {
                up.recycle()
            }
        }

        press(700f, 300f) // on the inner ScrollView, which consumed it
        assertEquals(listOf(900L to "pointerdown"), events)
        press(200f, 150f) // on a button (a click consumer)
        assertEquals(listOf(900L to "pointerdown"), events.filter { it.second == "pointerdown" })
        press(700f, 2000f) // on the page's empty space
        assertEquals(listOf(900L to "pointerdown"), events)
        // Under a view with pointer handlers: that view's press, not sent again to the root.
        press(200f, 900f)
        assertEquals(listOf(901L to "pointerdown", 901L to "pointerup"), events)
        // The page root keeps the root view's scroll handler (setHandlers does not replace it).
        pageScroll.scrollToDp(0f, 50f, animated = false)
        assertTrue("the root view still hears the page scroll", rootScrolls > 0)
        // Calibration: without document listeners nothing reaches the root.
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

        var time = 1000L
        fun tapButton() {
            // The button's middle in the root view (the page and its scroll view sit at 0, 0).
            val x = (root.pageScrollView.left + page.left + button.left + button.width / 2).toFloat()
            val y = (root.pageScrollView.top + page.top + button.top + button.height / 2).toFloat()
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

        assertTrue(field.requestFocus())
        tapButton()
        assertEquals("the button heard its pointerdown", listOf(77L), downs)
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
        val host = createHost(activity) { node, type, _, extra ->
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
        val host = createHost(activity)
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

    /**
     * `layoutDumpJson` reports the transformed axis-aligned bounding box (matching Chromium's
     * `getBoundingClientRect()` for `rotate-90`, e.g. ResizableHandle grip) and preserves
     * bake-core's `lines == 0` for clipped zero-line boxes (`.sr-only`).
     */
    @Test
    fun layoutDumpRectAppliesRotationAabbAndPreservesClippedZeroLineCount() {
        val activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().get()
        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val handle = BakeView(activity)
        docRoot.addView(handle)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)
        rootContainer.layout(0, 0, 1000, 10000)
        pageScroll.applyFrame(0, 0, 1000, 2000)
        docRoot.applyFrame(0, 0, 1000, 10000)
        // Untransformed 4x24 dp grip at (278.5, 4356) dp with density=2 -> px (557, 8712, 8, 48).
        handle.applyFrame(557, 8712, 557 + 8, 8712 + 48)
        handle.pivotX = 4f
        handle.pivotY = 24f
        handle.rotation = 90f

        val pageLoc = IntArray(2)
        pageScroll.getLocationOnScreen(pageLoc)
        val rect = computeViewDocumentRectDp(handle, pageScroll, pageLoc, pageScroll.scrollX, pageScroll.scrollY, 2f)
        // Rotating 4x24 around its center (280.5, 4368) produces [268.5, 4366, 24, 4] matching Chromium.
        assertEquals(268.5, rect[0], 0.01)
        assertEquals(4366.0, rect[1], 0.01)
        assertEquals(24.0, rect[2], 0.01)
        assertEquals(4.0, rect[3], 0.01)

        // Clipped `.sr-only` text (`coreLines == 0`) stays 0; normal text uses view's line count.
        assertEquals(0, resolveDumpLineCount(0, 1))
        assertEquals(2, resolveDumpLineCount(2, 2))
        assertEquals(3, resolveDumpLineCount(-1, 3))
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

    @Test
    fun tappingPointerOnlyChildFiresChildPointerEventsAndNearestPressableAncestorPress() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val grandparent = BakeView(activity)
        val parent = BakeView(activity)
        val wrapper = BakeView(activity)
        val child = BakeView(activity)
        wrapper.addView(child)
        parent.addView(wrapper)
        grandparent.addView(parent)
        docRoot.addView(grandparent)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        grandparent.applyFrame(0, 0, 600, 600)
        parent.applyFrame(20, 20, 420, 220)
        wrapper.applyFrame(10, 10, 310, 150)
        child.applyFrame(10, 10, 210, 110)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(grandparent, 10L, HANDLER_PRESS)
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        var time = 1000L
        fun dispatch(action: Int, x: Float, y: Float, downTime: Long = time, eventTime: Long = time) {
            val ev = MotionEvent.obtain(downTime, eventTime, action, x + loc[0], y + loc[1], 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }

        // 1. Clean tap (with tiny jitter inside touch slop) fires child pointerdown/pointerup AND parent press.
        val cx = 100f
        val cy = 90f
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_MOVE, cx + 2f, cy + 2f, downTime = time, eventTime = time + 10)
        dispatch(MotionEvent.ACTION_UP, cx + 2f, cy + 2f, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointermove", 30L to "pointerup", 20L to "press"),
            events,
        )

        // 2. Re-applying setHandlers mid-gesture (e.g. React state update on pointerdown) preserves tap forwarding.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        host.setHandlers(child, 30L, HANDLER_POINTER)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup", 20L to "press"),
            events,
        )

        // 3. Removing HANDLER_PRESS from parent falls through to grandparent.
        events.clear()
        host.setHandlers(parent, 20L, 0)
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup", 10L to "press"),
            events,
        )

        // 4. Child with BOTH HANDLER_POINTER and HANDLER_PRESS fires press only on child (no duplicate ancestor press).
        events.clear()
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER or HANDLER_PRESS)
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup", 30L to "press"),
            events,
        )

        // 5. Disabled clickable parent blocks press and does not fall through to grandparent.
        events.clear()
        host.setHandlers(child, 30L, HANDLER_POINTER)
        parent.isEnabled = false
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(30L to "pointerdown", 30L to "pointerup"),
            events,
        )
    }

    @Test
    fun draggingOrCancellingPointerOnlyChildDoesNotFireParentPress() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val parent = BakeView(activity)
        val child = BakeView(activity)
        parent.addView(child)
        docRoot.addView(parent)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        parent.applyFrame(20, 20, 420, 220)
        child.applyFrame(10, 10, 310, 160)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        val slop = android.view.ViewConfiguration.get(activity).scaledTouchSlop.toFloat()
        var time = 2000L
        fun dispatch(action: Int, x: Float, y: Float, downTime: Long = time, eventTime: Long = time) {
            val ev = MotionEvent.obtain(downTime, eventTime, action, x + loc[0], y + loc[1], 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }

        val cx = 100f
        val cy = 90f

        // 1. Drag beyond touch slop (even returning to the start point) must NOT fire parent press.
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_MOVE, cx + slop + 20f, cy, downTime = time, eventTime = time + 16)
        dispatch(MotionEvent.ACTION_MOVE, cx, cy, downTime = time, eventTime = time + 32)
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 48)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(events.any { it == (30L to "pointerdown") })
        assertTrue(events.any { it == (30L to "pointermove") })
        assertTrue(events.any { it == (30L to "pointerup") })
        assertFalse("drag past touch slop must not fire parent press", events.any { it.second == "press" })

        // 2. ACTION_CANCEL (pointercancel) must NOT fire parent press.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_CANCEL, cx, cy, downTime = time, eventTime = time + 16)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointercancel"), events)

        // 3. Multi-touch (second finger down) must NOT fire parent press.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        val props2 = arrayOf(
            MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_FINGER },
            MotionEvent.PointerProperties().apply { id = 1; toolType = MotionEvent.TOOL_TYPE_FINGER },
        )
        val coords2 = arrayOf(
            MotionEvent.PointerCoords().apply { x = cx + loc[0]; y = cy + loc[1]; pressure = 1f; size = 1f },
            MotionEvent.PointerCoords().apply { x = cx + 20f + loc[0]; y = cy + loc[1]; pressure = 1f; size = 1f },
        )
        val pointerDown = MotionEvent.obtain(
            time, time + 10, MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            2, props2, coords2, 0, 0, 1f, 1f, 0, 0, 0, 0,
        )
        pointerDown.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
        try {
            rootContainer.dispatchTouchEvent(pointerDown)
        } finally {
            pointerDown.recycle()
        }
        val pointerUp = MotionEvent.obtain(
            time, time + 20, MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
            2, props2, coords2, 0, 0, 1f, 1f, 0, 0, 0, 0,
        )
        pointerUp.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
        try {
            rootContainer.dispatchTouchEvent(pointerUp)
        } finally {
            pointerUp.recycle()
        }
        dispatch(MotionEvent.ACTION_UP, cx, cy, downTime = time, eventTime = time + 30)
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse("multi-touch must not fire parent press", events.any { it.second == "press" })

        // 4. Scroll container intercepting a vertical drag cancels the pointer-only child without firing parent press.
        events.clear()
        docRoot.applyFrame(0, 0, 1080, 5000)
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, cx, cy, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_MOVE, cx, cy - slop - 40f, downTime = time, eventTime = time + 16)
        dispatch(MotionEvent.ACTION_UP, cx, cy - slop - 40f, downTime = time, eventTime = time + 32)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(events.any { it == (30L to "pointerdown") })
        assertTrue(events.any { it == (30L to "pointercancel") })
        assertFalse("scroll intercept must not fire parent press", events.any { it.second == "press" })

        // 5. Non-primary button (e.g. stylus/secondary button) must NOT fire parent press.
        events.clear()
        pageScroll.scrollToDp(0f, 0f, animated = false)
        docRoot.applyFrame(0, 0, 1080, 2400)
        time += 200
        val btnProps = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_STYLUS })
        val btnCoords = arrayOf(MotionEvent.PointerCoords().apply { x = cx + loc[0]; y = cy + loc[1]; pressure = 1f; size = 1f })
        for ((action, t, btn) in listOf(
            Triple(MotionEvent.ACTION_DOWN, time, MotionEvent.BUTTON_STYLUS_PRIMARY),
            Triple(MotionEvent.ACTION_UP, time + 20, 0),
        )) {
            val ev = MotionEvent.obtain(time, t, action, 1, btnProps, btnCoords, 0, btn, 1f, 1f, 0, 0, 0, 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointerup"), events)
    }

    @Test
    fun pointerOnlyChildLiftBoundsRequireLiftInsideChildOrPressableAncestor() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        val host = createHost(activity) { node, type, _, _ -> events.add(node to type) }

        val rootContainer = FrameLayout(activity)
        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val parent = BakeView(activity)
        val child = BakeView(activity)
        parent.addView(child)
        docRoot.addView(parent)
        pageScroll.addView(docRoot)
        rootContainer.addView(pageScroll)
        activity.setContentView(rootContainer)

        rootContainer.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        // Parent occupies [100, 300) x [100, 200); small child sits flush at parent's left edge [0, 8) x [0, 8).
        parent.applyFrame(100, 100, 300, 200)
        child.applyFrame(0, 0, 8, 8)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(parent, 20L, HANDLER_PRESS)
        host.setHandlers(child, 30L, HANDLER_POINTER)

        val loc = IntArray(2)
        rootContainer.getLocationOnScreen(loc)
        var time = 3000L
        fun dispatch(action: Int, x: Float, y: Float, downTime: Long = time, eventTime: Long = time) {
            val ev = MotionEvent.obtain(downTime, eventTime, action, x + loc[0], y + loc[1], 0)
            ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
            try {
                rootContainer.dispatchTouchEvent(ev)
            } finally {
                ev.recycle()
            }
        }

        // (a) Lifting outside BOTH child and parent (at x=97, 5px left of down=102 -> within touchSlopPx)
        // must NOT fire parent press.
        dispatch(MotionEvent.ACTION_DOWN, 102f, 104f, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, 97f, 104f, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointerup"), events)

        // (b) Jittering slightly off the small child onto parent (x=106 -> 111, 5px right -> outside child [0,8),
        // inside parent [0,200), and within touchSlopPx) DOES fire parent press.
        events.clear()
        time += 200
        dispatch(MotionEvent.ACTION_DOWN, 106f, 104f, downTime = time, eventTime = time)
        dispatch(MotionEvent.ACTION_UP, 111f, 104f, downTime = time, eventTime = time + 20)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(30L to "pointerdown", 30L to "pointerup", 20L to "press"), events)
    }

    @Test
    fun pointerOnlyChildRespectsModalAndBakeHostBoundariesAndPointerUpMutations() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val events = ArrayList<Pair<Long, String>>()
        var onPointerUpHook: (() -> Unit)? = null
        val host = createHost(activity) { node, type, _, _ ->
            events.add(node to type)
            if (type == "pointerup") onPointerUpHook?.invoke()
        }

        val hostOuter = FrameLayout(activity)
        var hostOuterClicks = 0
        hostOuter.isClickable = true
        hostOuter.setOnClickListener { hostOuterClicks++ }

        val pageScroll = BakeScroll(activity)
        val docRoot = BakeView(activity)
        val behindModal = BakeView(activity)
        val modal = BakeModalView(activity)
        val modalChild = BakeView(activity)
        val pageChild = BakeView(activity)

        modal.addView(modalChild)
        behindModal.addView(modal)
        docRoot.addView(behindModal)
        docRoot.addView(pageChild)
        pageScroll.addView(docRoot)
        hostOuter.addView(pageScroll)
        activity.setContentView(hostOuter)

        hostOuter.layout(0, 0, 1080, 2400)
        pageScroll.applyFrame(0, 0, 1080, 2400)
        docRoot.applyFrame(0, 0, 1080, 2400)
        behindModal.applyFrame(0, 0, 400, 300)
        modal.applyFrame(0, 0, 300, 200)
        modalChild.applyFrame(10, 10, 150, 110)
        pageChild.applyFrame(0, 400, 200, 500)

        host.rootViewProvider = { pageScroll }
        host.rootScrollProvider = { 0 to 0 }
        host.setHandlers(behindModal, 40L, HANDLER_PRESS)
        host.setHandlers(modal, 50L, HANDLER_PRESS)
        host.setHandlers(modalChild, 60L, HANDLER_POINTER)
        host.setHandlers(pageChild, 70L, HANDLER_POINTER)

        val loc = IntArray(2)
        hostOuter.getLocationOnScreen(loc)
        var time = 4000L
        fun tap(x: Float, y: Float) {
            time += 200
            for ((action, t) in listOf(MotionEvent.ACTION_DOWN to time, MotionEvent.ACTION_UP to time + 20)) {
                val ev = MotionEvent.obtain(time, t, action, x + loc[0], y + loc[1], 0)
                ev.offsetLocation(-loc[0].toFloat(), -loc[1].toFloat())
                try {
                    hostOuter.dispatchTouchEvent(ev)
                } finally {
                    ev.recycle()
                }
            }
            shadowOf(Looper.getMainLooper()).idle()
        }

        // (a) Clickable BakeModalView fires when its pointer-only child is tapped.
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup", 50L to "press"), events)

        // (b) Non-clickable unhoisted BakeModalView blocks clicks from escaping to behindModal.
        events.clear()
        host.setHandlers(modal, 50L, 0)
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup"), events)

        // (c) Clickable non-BakeNative host FrameLayout outside BakeNative is NEVER invoked (even without rootViewProvider).
        events.clear()
        tap(50f, 450f)
        assertEquals(listOf(70L to "pointerdown", 70L to "pointerup"), events)
        assertEquals(0, hostOuterClicks)

        events.clear()
        host.rootViewProvider = null
        tap(50f, 450f)
        assertEquals(listOf(70L to "pointerdown", 70L to "pointerup"), events)
        assertEquals(0, hostOuterClicks)

        // (d) Synchronous onPointerUp mutations (hiding, detaching, or making child clickable) suppress ancestor press.
        host.rootViewProvider = { pageScroll }
        host.setHandlers(modal, 50L, HANDLER_PRESS)

        events.clear()
        onPointerUpHook = { modalChild.visibility = android.view.View.GONE }
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup"), events)
        modalChild.visibility = android.view.View.VISIBLE

        events.clear()
        onPointerUpHook = { host.setHandlers(modalChild, 60L, HANDLER_POINTER or HANDLER_PRESS) }
        tap(50f, 50f)
        assertEquals(listOf(60L to "pointerdown", 60L to "pointerup"), events)
        host.setHandlers(modalChild, 60L, HANDLER_POINTER)

        events.clear()
        onPointerUpHook = { modal.removeView(modalChild) }
        tap(50f, 50f)
        assertTrue(events.any { it == (60L to "pointerdown") })
        assertTrue(events.any { it == (60L to "pointerup") })
        assertFalse("detaching child during pointerup must not fire ancestor press", events.any { it.second == "press" })
        onPointerUpHook = null
    }
}
