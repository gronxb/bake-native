package com.bakenative

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.widget.SeekBar
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeNegativeZRangeTouchTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun makeSlider(zIndex: Int = -1): Pair<BakeControlView, MutableList<Double>> {
        val changes = mutableListOf<Double>()
        val control = BakeControlView(context)
        control.applySelectPayload("""{"min":0,"max":100,"step":1,"value":20}""")
        control.applyControl(BakeControlView.KIND_SLIDER, "20", checked = false, disabled = false, numericValue = 20.0)
        control.applyVisual(
            bgArgb = 0,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
            zIndex = zIndex, borderStyle = 0,
        )
        control.setSliderHandlers(
            onInput = { changes.add(it) },
            onChange = { changes.add(it) },
        )
        control.applyFrame(0, 0, 200, 48)
        return control to changes
    }

    private fun attach(root: BakeView) {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        activity.setContentView(root)
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun sendTapAndDrag(target: BakeView, startX: Float, startY: Float, endX: Float, endY: Float) {
        val downTime = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, startX, startY, 0)
        val move = MotionEvent.obtain(downTime, downTime + 16, MotionEvent.ACTION_MOVE, endX, endY, 0)
        val up = MotionEvent.obtain(downTime, downTime + 32, MotionEvent.ACTION_UP, endX, endY, 0)
        try {
            target.dispatchTouchEvent(down)
            target.dispatchTouchEvent(move)
            target.dispatchTouchEvent(up)
        } finally {
            down.recycle()
            move.recycle()
            up.recycle()
        }
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    fun plainFrontDivBlocksTapAndDragFromNegativeZSeekBarBehindIt() {
        val container = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val frontCard = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        // Add slider AFTER frontCard in DOM order; only z-index (-1 vs 0) places it behind.
        container.addView(frontCard)
        container.addView(slider)

        sendTapAndDrag(container, 140f, 24f, 180f, 24f)

        assertEquals(initialProgress, seekBar.progress)
        assertTrue("expected no slider events, got $changes", changes.isEmpty())
    }

    @Test
    fun listenerLessFrontOverlayBlocksTapOnBehindClickableSibling() {
        var behindClicks = 0
        val container = BakeView(context).apply { applyFrame(0, 0, 200, 80) }
        val behindButton = BakeView(context).apply {
            applyFrame(0, 0, 200, 80)
            isClickable = true
            setOnClickListener { behindClicks++ }
        }
        // Opaque fixed/positioned front overlay with NO click/touch listener.
        val frontOverlay = BakeView(context).apply { applyFrame(0, 0, 200, 80) }

        container.addView(behindButton)
        container.addView(frontOverlay)
        attach(container)
        container.applyFrame(0, 0, 200, 80)
        behindButton.applyFrame(0, 0, 200, 80)
        frontOverlay.applyFrame(0, 0, 200, 80)

        sendTapAndDrag(container, 100f, 40f, 100f, 40f)
        assertEquals("opaque listener-less front sibling must block behind button", 0, behindClicks)

        // Marking the overlay pointer-events: none lets taps pass through to behindButton.
        frontOverlay.passesPointerThrough = true
        sendTapAndDrag(container, 100f, 40f, 100f, 40f)
        assertEquals("pointer-events: none overlay must pass tap through to behind button", 1, behindClicks)
    }

    @Test
    fun overflowingNonInteractiveCardBlocksBehindClickableSibling() {
        var behindClicks = 0
        val root = BakeView(context).apply { applyFrame(0, 0, 300, 300) }
        val behindButton = BakeView(context).apply {
            applyFrame(0, 0, 200, 80)
            isClickable = true
            setOnClickListener { behindClicks++ }
        }
        val parentBox = BakeView(context).apply { applyFrame(0, 100, 100, 140) }
        // Non-interactive card overflowing above parentBox onto [0, 20, 120, 70]
        val overflowingCard = BakeView(context).apply { applyFrame(0, -80, 120, -30) }

        parentBox.addView(overflowingCard)
        root.addView(behindButton)
        root.addView(parentBox)
        attach(root)
        root.applyFrame(0, 0, 300, 300)
        behindButton.applyFrame(0, 0, 200, 80)
        parentBox.applyFrame(0, 100, 100, 140)
        overflowingCard.applyFrame(0, -80, 120, -30)

        // Tap covered area -> blocked by overflowingCard
        sendTapAndDrag(root, 50f, 45f, 50f, 45f)
        assertEquals("overflowing non-interactive card must block behind button", 0, behindClicks)

        // Tap uncovered area of behindButton -> clicks through
        sendTapAndDrag(root, 160f, 45f, 160f, 45f)
        assertEquals("uncovered area of behind button must still click", 1, behindClicks)
    }

    @Test
    fun plainFrontDivStillBubblesClickToClickableParentWithoutTouchingBehindSeekBar() {
        var parentClicks = 0
        val parent = BakeView(context).apply {
            applyFrame(0, 0, 200, 48)
            isClickable = true
            setOnClickListener { parentClicks++ }
        }
        val frontCard = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        parent.addView(frontCard)
        parent.addView(slider)
        attach(parent)
        parent.applyFrame(0, 0, 200, 48)
        frontCard.applyFrame(0, 0, 200, 48)
        slider.applyFrame(0, 0, 200, 48)

        sendTapAndDrag(parent, 140f, 24f, 140f, 24f)

        assertEquals(1, parentClicks)
        assertEquals(initialProgress, seekBar.progress)
        assertTrue(changes.isEmpty())
    }

    @Test
    fun clickableFrontSiblingReceivesTapWithoutTouchingBehindNegativeZSeekBar() {
        var frontClicks = 0
        val container = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val frontBtn = BakeView(context).apply {
            applyFrame(0, 0, 200, 48)
            isClickable = true
            setOnClickListener { frontClicks++ }
        }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        container.addView(frontBtn)
        container.addView(slider)
        attach(container)
        container.applyFrame(0, 0, 200, 48)
        frontBtn.applyFrame(0, 0, 200, 48)
        slider.applyFrame(0, 0, 200, 48)

        sendTapAndDrag(container, 140f, 24f, 140f, 24f)

        assertEquals(1, frontClicks)
        assertEquals(initialProgress, seekBar.progress)
        assertTrue(changes.isEmpty())
    }

    @Test
    fun plainFrontDivInsideScrollStillScrollsVerticallyWithoutTouchingBehindSeekBar() {
        val scroll = BakeScroll(context).apply { applyFrame(0, 0, 200, 100) }
        val content = BakeView(context).apply { applyFrame(0, 0, 200, 600) }
        val stage = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val frontCard = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        stage.addView(frontCard)
        stage.addView(slider)
        content.addView(stage)
        scroll.addView(content)

        val downTime = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, 120f, 40f, 0)
        val move1 = MotionEvent.obtain(downTime, downTime + 16, MotionEvent.ACTION_MOVE, 120f, 10f, 0)
        val move2 = MotionEvent.obtain(downTime, downTime + 32, MotionEvent.ACTION_MOVE, 120f, -60f, 0)
        val up = MotionEvent.obtain(downTime, downTime + 48, MotionEvent.ACTION_UP, 120f, -60f, 0)
        try {
            scroll.dispatchTouchEvent(down)
            scroll.dispatchTouchEvent(move1)
            scroll.dispatchTouchEvent(move2)
            scroll.dispatchTouchEvent(up)
        } finally {
            down.recycle()
            move1.recycle()
            move2.recycle()
            up.recycle()
        }

        assertTrue("expected BakeScroll to scroll vertically, got scrollY=${scroll.scrollY}", scroll.scrollY > 0)
        assertEquals(initialProgress, seekBar.progress)
        assertTrue(changes.isEmpty())
    }

    @Test
    fun stackingContextParentAllowsHittingUncoveredVisibleNegativeZSeekBarChild() {
        // Per CSS 2.2 Appendix E, a stacking context paints its z-index: -1 child in front of its
        // own background, so with no covering sibling the visible SeekBar receives touches.
        val parent = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        parent.addView(slider)
        sendTapAndDrag(parent, 150f, 24f, 185f, 24f)

        assertTrue(
            "expected uncovered z-index: -1 SeekBar in stacking context to receive drag (initial=$initialProgress, now=${seekBar.progress})",
            seekBar.progress > initialProgress && changes.isNotEmpty(),
        )
    }

    @Test
    fun pointerEventsNoneFrontOverlayInsideOpaqueParentAllowsTouchesToReachBehindSeekBar() {
        val container = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val overlay = BakeView(context).apply {
            applyFrame(0, 0, 200, 48)
            passesPointerThrough = true
        }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        container.addView(overlay)
        container.addView(slider)

        sendTapAndDrag(container, 150f, 24f, 185f, 24f)

        assertTrue(
            "expected pointer-events: none overlay to let touches reach SeekBar (initial=$initialProgress, now=${seekBar.progress})",
            seekBar.progress > initialProgress && changes.isNotEmpty(),
        )
    }

    @Test
    fun pointerEventsNoneContainerWithChildrenNeverFiresItsOwnOnTouchListener() {
        var containerTouchCalls = 0
        val container = BakeView(context).apply {
            applyFrame(0, 0, 200, 48)
            passesPointerThrough = true
            setOnTouchListener { _, _ ->
                containerTouchCalls++
                true
            }
        }
        val nonInteractiveChild = BakeView(context).apply { applyFrame(0, 0, 100, 48) }
        container.addView(nonInteractiveChild)

        val downTime = SystemClock.uptimeMillis()
        // 1. Tap over the non-interactive child inside the pass-through container.
        val downOnChild = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, 50f, 24f, 0)
        // 2. Tap over empty space inside the pass-through container.
        val downOnEmpty = MotionEvent.obtain(downTime + 50, downTime + 50, MotionEvent.ACTION_DOWN, 150f, 24f, 0)
        try {
            assertFalse(container.dispatchTouchEvent(downOnChild))
            assertFalse(container.dispatchTouchEvent(downOnEmpty))
        } finally {
            downOnChild.recycle()
            downOnEmpty.recycle()
        }

        assertEquals(
            "pointer-events: none container with children must never invoke its own OnTouchListener",
            0,
            containerTouchCalls,
        )
    }

    @Test
    fun guardedSingleChildFallbackInvokesOnInterceptTouchEventDownExactlyOnce() {
        var downInterceptCount = 0
        val container = object : BakeView(context) {
            override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
                if (ev.actionMasked == MotionEvent.ACTION_DOWN) downInterceptCount++
                return super.onInterceptTouchEvent(ev)
            }
        }.apply { applyFrame(0, 0, 200, 48) }
        val frontCard = BakeView(context).apply { applyFrame(0, 0, 200, 48) }
        val (slider, _) = makeSlider(zIndex = -1)
        container.addView(frontCard)
        container.addView(slider)

        val downTime = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, 140f, 24f, 0)
        try {
            container.dispatchTouchEvent(down)
        } finally {
            down.recycle()
        }

        assertEquals(1, downInterceptCount)
    }

    @Test
    fun pointerEventsNoneContainerOverflowTouchNeverFiresOnTouchListenerOnMoveOrUp() {
        var containerTouchCalls = 0
        var overflowClicks = 0
        val container = BakeView(context).apply {
            applyFrame(0, 0, 200, 100)
            passesPointerThrough = true
            setOnTouchListener { _, _ ->
                containerTouchCalls++
                true
            }
        }
        // Zero-sized unclipped anchor whose overflowing clickable child sits at (20..120, 10..58).
        val anchor = BakeView(context).apply { applyFrame(0, 0, 0, 0) }
        val overflowBtn = BakeView(context).apply {
            applyFrame(20, 10, 120, 58)
            isClickable = true
            setOnClickListener { overflowClicks++ }
        }
        anchor.addView(overflowBtn)
        container.addView(anchor)
        attach(container)
        container.applyFrame(0, 0, 200, 100)
        anchor.applyFrame(0, 0, 0, 0)
        overflowBtn.applyFrame(20, 10, 120, 58)

        val downTime = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, 60f, 30f, 0)
        val move = MotionEvent.obtain(downTime, downTime + 16, MotionEvent.ACTION_MOVE, 62f, 30f, 0)
        val up = MotionEvent.obtain(downTime, downTime + 32, MotionEvent.ACTION_UP, 62f, 30f, 0)
        try {
            assertTrue(container.dispatchTouchEvent(down))
            assertTrue(container.dispatchTouchEvent(move))
            assertTrue(container.dispatchTouchEvent(up))
        } finally {
            down.recycle()
            move.recycle()
            up.recycle()
        }
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(1, overflowClicks)
        assertEquals(
            "passesPointerThrough container must never fire its own OnTouchListener on DOWN/MOVE/UP",
            0,
            containerTouchCalls,
        )
    }

    @Test
    fun midGestureInterceptFromFrontChildStaysInSelfTouchUntilUp() {
        var frontClicks = 0
        val scroll = BakeScroll(context).apply { applyFrame(0, 0, 200, 100) }
        val frontBtn = BakeView(context).apply {
            applyFrame(0, 0, 200, 600)
            isClickable = true
            setOnClickListener { frontClicks++ }
        }
        val (slider, changes) = makeSlider(zIndex = -1)
        val seekBar = slider.getChildAt(0) as SeekBar
        val initialProgress = seekBar.progress

        scroll.addView(frontBtn)
        scroll.addView(slider)
        attach(scroll)
        scroll.applyFrame(0, 0, 200, 100)
        frontBtn.applyFrame(0, 0, 200, 600)
        slider.applyFrame(0, 0, 200, 48)

        // 1. Press on frontBtn (enters activeTouchTarget), drag vertically so BakeScroll intercepts
        //    mid-gesture on MOVE #1, then continue dragging on MOVE #2 and release on UP.
        val downTime = SystemClock.uptimeMillis()
        val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, 100f, 40f, 0)
        val move1 = MotionEvent.obtain(downTime, downTime + 16, MotionEvent.ACTION_MOVE, 100f, 5f, 0)
        val move2 = MotionEvent.obtain(downTime, downTime + 32, MotionEvent.ACTION_MOVE, 100f, -45f, 0)
        val up = MotionEvent.obtain(downTime, downTime + 48, MotionEvent.ACTION_UP, 100f, -45f, 0)
        try {
            assertTrue(scroll.dispatchTouchEvent(down))
            assertTrue(scroll.dispatchTouchEvent(move1))
            val scrollAfterMove1 = scroll.scrollY
            assertTrue(scroll.dispatchTouchEvent(move2))
            assertTrue(
                "subsequent MOVE after mid-gesture intercept must keep scrolling via selfHandlingTouch (afterMove1=$scrollAfterMove1, afterMove2=${scroll.scrollY})",
                scroll.scrollY > scrollAfterMove1,
            )
            assertTrue(scroll.dispatchTouchEvent(up))
        } finally {
            down.recycle()
            move1.recycle()
            move2.recycle()
            up.recycle()
        }
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals("intercepted drag must cancel frontBtn click", 0, frontClicks)
        assertEquals(initialProgress, seekBar.progress)
        assertTrue(changes.isEmpty())

        // 2. Subsequent tap after UP must route cleanly to frontBtn again (selfHandlingTouch cleared).
        sendTapAndDrag(scroll, 100f, 40f, 100f, 40f)
        assertEquals(1, frontClicks)
        assertEquals(initialProgress, seekBar.progress)
    }

    @Test
    fun zIndexAutoPositionedOverlayDrawsAndReceivesTouchesAboveFollowingNormalFlowText() {
        var overlayClicks = 0
        var underTextClicks = 0
        val host = BakeViewHost(
            context = context,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onSetScrollOffset = { _, _, _ -> },
        )
        val container = BakeView(context).apply { applyFrame(0, 0, 240, 60) }
        val overlay = BakeView(context).apply {
            applyFrame(0, 0, 240, 60)
            isClickable = true
            setOnClickListener { overlayClicks++ }
        }
        val underText = BakeText(context).apply {
            applyFrame(0, 0, 240, 60)
            isClickable = true
            setOnClickListener { underTextClicks++ }
        }
        // DOM order: positioned overlay FIRST, normal-flow text SECOND (overlapping identical bounds).
        container.addView(overlay)
        container.addView(underText)
        host.setVisual(
            overlay,
            bgArgb = 0xFF2563EB.toInt(),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthDp = 0f, borderArgb = 0, opacity = 1f, overflowClip = 0, elevationDp = 0f,
            zIndex = 0,
            borderStyle = BORDER_STYLE_POSITIONED_FLAG,
        )
        host.setVisual(
            underText,
            bgArgb = 0,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthDp = 0f, borderArgb = 0, opacity = 1f, overflowClip = 0, elevationDp = 0f,
            zIndex = 0,
            borderStyle = 0,
        )
        attach(container)
        container.applyFrame(0, 0, 240, 60)
        overlay.applyFrame(0, 0, 240, 60)
        underText.applyFrame(0, 0, 240, 60)

        assertTrue(
            "z-index: auto positioned overlay must have strictly higher Z than following normal-flow text",
            overlay.z > underText.z,
        )
        val reverseOrder = BakeHitTestLogic.reversePaintOrderIndices(floatArrayOf(overlay.z, underText.z))
        assertEquals(0, reverseOrder[0])
        assertEquals(1, reverseOrder[1])

        sendTapAndDrag(container, 120f, 30f, 120f, 30f)
        assertEquals("positioned overlay must receive tap", 1, overlayClicks)
        assertEquals("following normal-flow text must NOT intercept tap", 0, underTextClicks)
    }
}
