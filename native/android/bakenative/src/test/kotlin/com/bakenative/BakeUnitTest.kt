package com.bakenative

import android.content.Context
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeUnitTest {
    private fun context(): Context = RuntimeEnvironment.getApplication()

    private fun makeHost(
        onEvent: (Long, String, Double, Any?) -> Unit = { _, _, _, _ -> },
    ): BakeViewHost = BakeViewHost(
        context = context(),
        onDispatchEvent = onEvent,
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Test
    fun tabBarReflectsSelectionAndBadgeChangesAndDoesNotDispatchDisabledItems() {
        val bar = BakeTabBarView(context())
        val events = mutableListOf<String>()
        bar.setTabSelectHandler { _, id -> events.add(id) }
        fun render(selected: String, badge: String, disabled: Boolean) {
            bar.applyTabBarPayload("""{"selected":"$selected","items":[
                {"id":"home","title":"Today","iconPath":"M0 0h12v12z"},
                {"id":"inbox","title":"Inbox","badge":"$badge","disabled":$disabled}
            ]}""")
        }

        render("home", "3", true)
        val home = requireNotNull(bar.findViewWithTag<View>("tab-home"))
        assertTrue(home.isSelected)
        val inbox = requireNotNull(bar.findViewWithTag<View>("tab-inbox"))
        assertEquals("Inbox, 3", inbox.contentDescription)
        assertFalse(inbox.isEnabled)
        inbox.performClick()
        assertTrue(events.isEmpty())

        render("home", "", false)
        bar.findViewWithTag<View>("tab-inbox").performClick()
        assertEquals(listOf("inbox"), events)
        render("inbox", "", false)
        assertTrue(bar.findViewWithTag<View>("tab-inbox").isSelected)
        assertEquals("Inbox", bar.findViewWithTag<View>("tab-inbox").contentDescription)
        bar.findViewWithTag<View>("tab-home").performClick()
        assertEquals(listOf("inbox", "home"), events)
    }

    @Test
    fun hidingAListRemovesItsRowsFromAccessibilityUntilItReturns() {
        val activity = org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).setup().get()
        val host = makeHost()
        val list = BakeView(activity)
        val row = BakeView(activity)
        list.addView(row)
        activity.setContentView(list)
        host.setA11y(row, 1, 0, 1 shl 8, "Field", "", "field")
        shadowOf(Looper.getMainLooper()).idle()
        list.layout(0, 0, 320, 640)
        row.layout(0, 0, 320, 60)
        fun accessibleBounds() = android.graphics.Rect().also { row.createAccessibilityNodeInfo().getBoundsInScreen(it) }
        assertEquals(60, accessibleBounds().height())
        host.setA11y(list, 0, 0, A11Y_HIDDEN, "", "", "")
        assertTrue(accessibleBounds().isEmpty)
        assertFalse(row.createAccessibilityNodeInfo().isVisibleToUser)
        assertTrue(row.isShown)
        host.setA11y(list, 0, 0, 0, "", "", "")
        assertEquals(60, accessibleBounds().height())
    }

    @Test
    fun createViewAndCustomViewRegistry() {
        val host = makeHost()
        assertTrue(host.createView(0) is BakeView)
        assertTrue(host.createView(1) is BakeText)
        assertTrue(host.createView(2) is BakeScroll)
        assertTrue(host.createView(3) is BakeRecyclerList)
        assertTrue(host.createView(4) is BakeImageView)
        assertTrue(host.createView(5) is BakeSvgView)
        assertTrue(host.createView(6) is BakeTextInput)
        assertTrue(host.createView(7) is BakeTextArea)
        assertTrue(host.createView(8) is BakeControlView)
        assertTrue(host.createView(10) is BakeHeaderView)
        assertTrue(host.createView(11) is BakeTabBarView)
        assertTrue(host.createView(12) is BakeModalView)
        assertTrue(host.createView(13) is BakeVideoView)
        assertTrue(host.createCustomView(9, 1) is BakeChart)

        val customTypeId = 4201
        BakeNativeCustomViewRegistry.register(customTypeId) { ctx -> View(ctx).apply { tag = "custom-video" } }
        try {
            val custom = host.createCustomView(9, customTypeId)
            assertEquals("custom-video", custom.tag)
        } finally {
            BakeNativeCustomViewRegistry.unregister(customTypeId)
        }
        assertEquals(15, host.viewsCreated)
    }

    @Test
    fun substituteCurrentColorSetsRootColorWithoutClobberingDescendantColors() {
        val xml = """<svg viewBox="0 0 320 96"><g color="#c62828" stroke="currentColor"><path d="M0 24h320" /></g><circle cx="120" cy="48" r="14" fill="currentColor" /></svg>"""
        val out = BakeImageLoader.substituteCurrentColor(xml, 0xFF1D1D1F.toInt())
        assertTrue(out.startsWith("""<svg viewBox="0 0 320 96" color="#1D1D1F">"""))
        assertTrue(out.contains("""<g color="#c62828" stroke="currentColor">"""))
        assertTrue(out.contains("""fill="currentColor""""))
    }

    @Test
    fun transformOriginPercentDividesBy100() {
        val host = makeHost()
        val v = host.createView(0) as BakeView
        host.setFrame(v, 0f, 0f, 200f, 100f)
        host.setTransform(v, 10f, 20f, 1.5f, 1.5f, 45f, 50f, 25f)
        assertEquals(v.width * 0.5f, v.pivotX, 0.01f)
        assertEquals(v.height * 0.25f, v.pivotY, 0.01f)
    }

    @Test
    fun shearedAffineTransformPreservesFullMatrixAndUpdatesOnResize() {
        val host = makeHost()
        val root = host.createView(0) as BakeView
        val v = host.createView(0) as BakeView
        host.insertChild(root, v, 0)
        host.setFrame(root, 0f, 0f, 400f, 400f)
        host.setFrame(v, 0f, 0f, 140f, 195f)

        // Sheared 2D affine matrix from perspective-projected holo-card tile (a*c + b*d != 0).
        val a = 0.851f
        val b = -0.081f
        val c = -0.051f
        val d = 0.928f
        val txDp = 12f
        val tyDp = -8f
        val density = context().resources.displayMetrics.density
        host.setTransformMatrix(v, a, b, c, d, txDp, tyDp, 50f, 50f)

        val anim = BakeStickyHelper.activeAnimationMatrix(v)
        assertNotNull("sheared transform must set animationMatrix", anim)
        assertEquals(0f, v.translationX, 0.001f)
        assertEquals(0f, v.translationY, 0.001f)
        assertEquals(1f, v.scaleX, 0.001f)
        assertEquals(1f, v.scaleY, 0.001f)
        assertEquals(0f, v.rotation, 0.001f)

        val px = v.width * 0.5f
        val py = v.height * 0.5f
        val pts = floatArrayOf(0f, 0f, v.width.toFloat(), 0f, v.width.toFloat(), v.height.toFloat())
        anim!!.mapPoints(pts)
        // Corner (0, 0) relative to center (-px, -py) maps to center + M*(-px, -py) + (txPx, tyPx)
        val expectedTlX = px + a * (-px) + c * (-py) + txDp * density
        val expectedTlY = py + b * (-px) + d * (-py) + tyDp * density
        val expectedTrX = px + a * (px) + c * (-py) + txDp * density
        val expectedTrY = py + b * (px) + d * (-py) + tyDp * density
        val expectedBrX = px + a * (px) + c * (py) + txDp * density
        val expectedBrY = py + b * (px) + d * (py) + tyDp * density
        assertEquals(expectedTlX, pts[0], 0.01f)
        assertEquals(expectedTlY, pts[1], 0.01f)
        assertEquals(expectedTrX, pts[2], 0.01f)
        assertEquals(expectedTrY, pts[3], 0.01f)
        assertEquals(expectedBrX, pts[4], 0.01f)
        assertEquals(expectedBrY, pts[5], 0.01f)

        // Touch coordinate mapping must include animationMatrix.
        val mapped = FloatArray(2)
        assertTrue(mapViewPointToAncestorPxInto(v, root, 0f, 0f, mapped))
        assertEquals(expectedTlX, mapped[0], 0.01f)
        assertEquals(expectedTlY, mapped[1], 0.01f)

        // Resizing the view must recompute the animationMatrix around the new center pivot.
        host.setFrame(v, 0f, 0f, 200f, 300f)
        val newPx = v.width * 0.5f
        val newPy = v.height * 0.5f
        val resizedPts = floatArrayOf(0f, 0f)
        BakeStickyHelper.activeAnimationMatrix(v)!!.mapPoints(resizedPts)
        assertEquals(newPx + a * (-newPx) + c * (-newPy) + txDp * density, resizedPts[0], 0.01f)
        assertEquals(newPy + b * (-newPx) + d * (-newPy) + tyDp * density, resizedPts[1], 0.01f)

        // Switching back to an orthogonal transform clears animationMatrix and restores standard View props.
        host.setTransformMatrix(v, 1f, 0f, 0f, 1f, 5f, 7f, 50f, 50f)
        assertEquals(null, BakeStickyHelper.activeAnimationMatrix(v))
        assertEquals(5f * density, v.translationX, 0.01f)
        assertEquals(7f * density, v.translationY, 0.01f)
    }

    @Test
    fun menuRolesExposeMenuItemRoleDescriptionAndScrollRespectsOverflowVisible() {
        val host = makeHost()
        val item = host.createView(0) as BakeView
        host.setA11y(item, 49, 0, (1 shl 8) or (1 shl 2), "Colm Tuite", "", "")
        val info = android.view.accessibility.AccessibilityNodeInfo.obtain()
        item.onInitializeAccessibilityNodeInfo(info)
        assertEquals("android.view.MenuItem", info.className)
        assertEquals("menu item", info.extras.getCharSequence("AccessibilityNodeInfo.roleDescription"))
        assertEquals("Colm Tuite", info.text)
        assertTrue(info.isCheckable)
        assertTrue(info.isChecked)

        val popper = host.createView(2) as BakeScroll
        assertTrue(popper.box.overflowClip)
        assertFalse(popper.clipChildren)
        host.setVisual(popper, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f)
        assertFalse("overflow: visible popover scroll container must not clip outer ring/shadow", popper.box.overflowClip)
    }

    @Test
    fun switchUsesHandlerChangeBitmask8Not4() {
        val events = ArrayList<Pair<String, Double>>()
        val host = makeHost { _, type, payload, _ -> events.add(type to payload) }
        val sw = BakeSwitchView(context())
        host.setHandlers(sw, 100L, 4) // HANDLER_INPUT only -> should NOT fire change
        sw.isChecked = true
        assertTrue(events.isEmpty())

        host.setHandlers(sw, 100L, 8) // HANDLER_CHANGE = 1 shl 3
        sw.isChecked = false
        assertEquals(1, events.size)
        assertEquals("change", events[0].first)
        assertEquals(0.0, events[0].second, 0.001)
    }

    @Test
    fun visualGradientZIndexAndDashedBorder() {
        val host = makeHost()
        val v = host.createView(0) as BakeView
        host.setFrame(v, 0f, 0f, 120f, 48f)
        host.setVisual(
            v, 0xFF1E293B.toInt(), 8f, 8f, 8f, 8f,
            2f, 0xFF38BDF8.toInt(), 0.9f, 1, 4f, 5, 1,
        )
        host.applyGradient(v, 90f, 2, 0xFF2563EB.toInt(), 0xFF9333EA.toInt(), 0, 0, 0f, 1f, 0f, 0f)
        assertEquals(5f, v.translationZ, 0.01f)
        assertEquals(0.9f, v.alpha, 0.01f)
        assertFalse(v.willNotDraw())
    }

    @Test
    fun pointerEventsDispatchTypedPayload() {
        val events = ArrayList<Triple<String, Double, Any?>>()
        val host = makeHost { _, type, payload, extra -> events.add(Triple(type, payload, extra)) }
        val v = host.createView(0) as BakeView
        host.setFrame(v, 0f, 0f, 100f, 100f)
        host.setHandlers(v, 200L, 1 shl 7) // HANDLER_POINTER
        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 20f, 30f, 0)
        v.dispatchTouchEvent(down)
        down.recycle()
        assertTrue(events.any { it.first == "pointerdown" && ((it.third as? Map<*, *>)?.get("pointerType") == "touch") })
    }

    @Test
    fun stickyConstraintComputesScrollOffset() {
        val sc = BakeStickyConstraint(
            edgeMask = 1,
            insetTop = 10f,
            insetRight = 0f,
            insetBottom = 0f,
            insetLeft = 0f,
            flowX = 0f,
            flowY = 100f,
            flowW = 300f,
            flowH = 40f,
            limitX = 0f,
            limitY = 100f,
            limitW = 300f,
            limitH = 500f,
        )
        assertEquals(0f to 0f, sc.offsetForScroll(0f, 50f, 300f, 600f))
        assertEquals(0f to 60f, sc.offsetForScroll(0f, 150f, 300f, 600f))
    }

    @Test
    fun listBindOnlyHintSkipsUnbindAndCanBeRemoved() {
        val events = mutableListOf<String>()
        val host = makeHost { _, name, _, _ -> events.add(name) }
        val list = host.createView(3) as BakeRecyclerList
        list.setListConfig(50, 64f)
        for (i in 0 until 8) host.insertChild(list, host.createView(0), i)
        val scroll = 1 shl 1
        val bindOnly = 1 shl 18
        host.setHandlers(list, 1L, scroll or bindOnly)
        host.setFrame(list, 0f, 0f, 320f, 128f)
        list.scrollBy(0, list.height)
        assertTrue("bind still dispatched", "bind" in events)
        assertFalse("no unbind listener", "unbind" in events)
        events.clear()
        host.setHandlers(list, 1L, scroll)
        list.scrollBy(0, list.height)
        assertTrue("legacy unbind restored", "unbind" in events)
    }

    @Test
    fun recyclerListRegistersAndUnregistersSlots() {
        val host = makeHost()
        val list = host.createView(3) as BakeRecyclerList
        list.setListConfig(500, 64f, false)
        for (i in 0 until 12) {
            val slot = host.createView(0)
            host.insertChild(list, slot, i)
        }
        assertEquals(12, list.registeredSlotCount)
        host.setFrame(list, 0f, 0f, 360f, 640f)
        assertTrue(list.width > 0 && list.height > 0)
    }

    @Test
    fun textAppliesValueAndVisualsWithoutCrash() {
        val host = makeHost()
        val tv = host.createView(1) as BakeText
        host.setFrame(tv, 10f, 20f, 180f, 24f)
        host.setText(tv, "BTC $94,210.50", 0xFF111827.toInt(), 15f, 600, 1, 2)
        assertEquals("BTC $94,210.50", tv.textValue)
    }

    @Test
    fun buttonOutsideZeroHeightAnchorIsTappableAndHasScreenBounds() {
        val activity = org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).setup().get()
        val host = makeHost()
        val page = BakeScroll(activity)
        val anchor = BakeView(activity)
        val button = BakeView(activity)
        activity.setContentView(page)
        page.addView(anchor)
        anchor.addView(button)
        // A fixed footer handles pointer moves. Dispatching a miss to its listener
        // would consume the down before the popover ever saw it.
        val footer = BakeView(activity)
        val slider = BakeView(activity)
        page.addView(footer)
        footer.addView(slider)
        slider.addView(BakeText(activity))
        slider.setOnTouchListener { _, _ -> true }
        host.setA11y(button, 1, 0, 1 shl 8, "Open", "", "open")
        var pressed = false
        button.setOnClickListener { pressed = true }
        shadowOf(Looper.getMainLooper()).idle()
        page.layout(0, 0, 300, 500)
        anchor.layout(0, 40, 300, 40)
        button.layout(10, 10, 100, 60)
        footer.layout(0, 400, 300, 500)
        slider.layout(0, 0, 300, 80)
        slider.getChildAt(0).layout(0, 0, 60, 30)
        val bounds = android.graphics.Rect()
        val container = anchor.createAccessibilityNodeInfo()
        container.getBoundsInScreen(bounds)
        assertEquals(50, bounds.height())
        assertTrue(container.isVisibleToUser)
        button.createAccessibilityNodeInfo().getBoundsInScreen(bounds)
        assertEquals(50, bounds.height())
        fun tapButton() {
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(0, 16, action, 60f, 65f, 0)
                page.dispatchTouchEvent(event)
                event.recycle()
            }
            shadowOf(Looper.getMainLooper()).idle()
        }
        tapButton()
        assertTrue(pressed)

        pressed = false
        anchor.box.overflowClip = true
        assertFalse(anchor.createAccessibilityNodeInfo().isVisibleToUser)
        button.createAccessibilityNodeInfo().getBoundsInScreen(bounds)
        assertTrue(bounds.isEmpty)
        tapButton()
        assertFalse(pressed)
    }

    @Test
    fun innerListGetsTheSwipeUntilItReachesItsEdge() {
        val host = makeHost()
        val page = host.createView(2) as BakeScroll
        val list = host.createView(2) as BakeScroll
        val rows = host.createView(0)
        val footer = host.createView(0)
        page.addView(list)
        page.addView(footer)
        list.addView(rows)
        page.layout(0, 0, 300, 500)
        list.layout(0, 50, 300, 350)
        rows.layout(0, 0, 300, 900)
        footer.layout(0, 350, 300, 900)

        fun intercepts(): Boolean {
            val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 100f, 200f, 0)
            val move = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_MOVE, 100f, 100f, 0)
            assertFalse(page.onInterceptTouchEvent(down))
            val intercepted = page.onInterceptTouchEvent(move)
            down.recycle()
            move.recycle()
            return intercepted
        }
        assertFalse(intercepts())
        list.scrollTo(0, 600)
        assertTrue(intercepts())
    }

    @Test
    fun touchActionNoneBlocksScrollInterceptAndInsetsApplyToText() {
        val host = makeHost()
        val scroll = host.createView(2) as BakeScroll
        val child = host.createView(0) as BakeView
        scroll.addView(child)
        host.setFrame(scroll, 0f, 0f, 300f, 400f)
        host.setFrame(child, 0f, 0f, 300f, 900f)
        host.setHandlers(child, 301L, BakeTouchAction.NONE)
        assertEquals(BakeTouchAction.NONE, BakeTouchAction.get(child))

        val down = MotionEvent.obtain(0L, 0L, MotionEvent.ACTION_DOWN, 50f, 50f, 0)
        val move = MotionEvent.obtain(0L, 16L, MotionEvent.ACTION_MOVE, 50f, 200f, 0)
        assertFalse(scroll.onInterceptTouchEvent(down))
        assertFalse(scroll.onInterceptTouchEvent(move))
        down.recycle()
        move.recycle()

        val hdr = host.createView(10) as BakeHeaderView
        host.setCustomPayload(hdr, 0, """{"title":"Contacts","transparent":true,"rightItems":[{"id":"star","systemImage":"star.fill","badge":"2"}]}""")
        assertTrue(hdr.isTransparentHeader)
        assertEquals("Contacts", hdr.headerTitleText)
        assertTrue(com.bakenative.HeaderIcons.paths.containsKey("star.fill"))
    }

    @Test
    fun imageDeliversOnLoadEvenWhenSourceAppliedBeforeHandler() {
        val events = ArrayList<String>()
        val host = makeHost { _, type, _, _ -> events.add(type) }
        val iv = host.createView(4) as BakeImageView
        host.setFrame(iv, 0f, 0f, 100f, 100f)
        val tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
        iv.applySource(tinyPng, 2)
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(events.isEmpty())

        host.setHandlers(iv, 404L, 1 shl 10) // HANDLER_LOAD attached after applySource (commit/hydration order)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("load"), events)

        // Calling setHandlers again for the same source must not duplicate onLoad
        host.setHandlers(iv, 404L, 1 shl 10)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("load"), events)

        // Missing image delivers onError when source was applied before handler too
        val ivErr = host.createView(4) as BakeImageView
        ivErr.applySource("asset://does-not-exist.png", 2)
        shadowOf(Looper.getMainLooper()).idle()
        host.setHandlers(ivErr, 405L, 1 shl 10)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("load", "error"), events)
    }

    @Test
    fun builtinAndCustomModulesWorkOnAndroid() {
        val host = makeHost()
        assertEquals("android", host.invokeModule("Platform", "getOS"))
        val info = host.invokeModule("Platform", "info") as Map<*, *>
        assertEquals("android", info["os"])
        assertEquals(true, host.invokeModule("Linking", "canOpenURL", listOf("https://bakenative.dev")))
        assertEquals(null, host.invokeModule("Storage", "setItem", listOf("k", "v")))
        assertEquals("v", host.invokeModule("Storage", "getItem", listOf("k")))

        host.registerModule("OrderScreen") { method, args ->
            if (method == "setTip") "ok:$args" else null
        }
        assertEquals("ok:[5]", host.invokeModule("OrderScreen", "setTip", listOf(5)))
    }

    private class FakeTerminalView(context: Context) : View(context), BakeNativeCustomView {
        var lastPayload: String? = null
        private var emitter: ((String, String?) -> Unit)? = null

        override fun applyCustomPayload(payload: String) {
            lastPayload = payload
        }

        override fun setCustomEventEmitter(emitter: ((event: String, payloadJson: String?) -> Unit)?) {
            this.emitter = emitter
        }

        fun emit(event: String, payloadJson: String?) {
            emitter?.invoke(event, payloadJson)
        }
    }

    @Test
    fun customViewProtocolAndAsyncModuleWorkOnAndroid() {
        val events = ArrayList<Triple<Long, String, Any?>>()
        val host = makeHost { nodePtr, type, _, extra -> events.add(Triple(nodePtr, type, extra)) }

        val customTypeId = 4301
        BakeNativeCustomViewRegistry.register(customTypeId) { ctx -> FakeTerminalView(ctx) }
        try {
            val view = host.createCustomView(9, customTypeId) as FakeTerminalView
            host.setHandlers(view, 777L, 1 shl 9)
            host.setCustomPayload(view, customTypeId, """{"cols":80,"rows":24}""")
            assertEquals("""{"cols":80,"rows":24}""", view.lastPayload)

            view.emit("terminaldata", """{"data":"pwd\n"}""")
            assertEquals(listOf(Triple(777L, "terminaldata", """{"data":"pwd\n"}""")), events)
        } finally {
            BakeNativeCustomViewRegistry.unregister(customTypeId)
        }

        val settled = ArrayList<Triple<Long, Boolean, Any?>>()
        host.onSettlePromise = { id, ok, value -> settled.add(Triple(id, ok, value)) }
        host.registerAsyncModule("SshClient") { method, args, resolve, reject ->
            if (method == "connect") {
                resolve(mapOf("connected" to true, "args" to args))
            } else {
                reject("unknown method: $method")
            }
        }
        assertTrue(host.registeredModuleNames().contains("SshClient"))

        assertEquals(2, host.invokeModuleWithReqId(42, "SshClient", "connect", listOf("host1"))[0])
        assertEquals(2, host.invokeModuleWithReqId(43, "SshClient", "bad", emptyList())[0])
        // Settling is posted to main looper so pending_promises_ is registered before settlePromise runs
        assertTrue(settled.isEmpty())
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(
            listOf(
                Triple(42L, true, mapOf("connected" to true, "args" to listOf("host1"))),
                Triple(43L, false, "unknown method: bad"),
            ),
            settled,
        )
    }

    @Test
    fun textMeasurerHonorsExplicitNewlinesWithinMaxWidth() {
        val measurer = BakeTextMeasurer(density = 2f)
        val singlePacked = measurer.measure("alpha", 14f, 400, 0, 200f)
        val multiPacked = measurer.measure("alpha\nbeta\ngamma", 14f, 400, 0, 200f)
        val singleH = Float.fromBits((singlePacked and 0xFFFFFFFFL).toInt())
        val multiH = Float.fromBits((multiPacked and 0xFFFFFFFFL).toInt())
        assertTrue(
            "explicit newline string must measure taller than single line (single=$singleH, multi=$multiH)",
            multiH >= singleH * 2.5f,
        )
    }
}
