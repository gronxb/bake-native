package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.MotionEvent
import android.view.ViewConfiguration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BakeOverflowHitTestTest {
    private fun tap(target: BakeView, x: Float, y: Float, startTime: Long = 100L) {
        val down = MotionEvent.obtain(startTime, startTime, MotionEvent.ACTION_DOWN, x, y, 0)
        val move = MotionEvent.obtain(startTime, startTime + 10, MotionEvent.ACTION_MOVE, x, y, 0)
        val up = MotionEvent.obtain(startTime, startTime + 20, MotionEvent.ACTION_UP, x, y, 0)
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
    fun tappingOverflowingChildHitsChildInsteadOfSiblingBehind() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val siblingBehind = BakeView(activity)
        val parentBox = BakeView(activity)
        val overflowingChild = BakeView(activity)

        var siblingClicks = 0
        var childClicks = 0
        siblingBehind.isClickable = true
        siblingBehind.setOnClickListener { siblingClicks++ }
        overflowingChild.isClickable = true
        overflowingChild.setOnClickListener { childClicks++ }

        parentBox.addView(overflowingChild)
        root.addView(siblingBehind)
        root.addView(parentBox)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        // Sibling behind occupies [0, 0, 200, 80]
        siblingBehind.applyFrame(0, 0, 200, 80)
        // Parent box is below at [0, 100, 100, 140] with overflow: visible (default)
        parentBox.applyFrame(0, 100, 100, 140)
        // Overflowing child positioned above parent at local [0, -80, 120, -30] -> root [0, 20, 120, 70]
        overflowingChild.applyFrame(0, -80, 120, -30)

        // Tap inside the overflowing child (over siblingBehind, outside parentBox)
        tap(root, 50f, 45f)
        assertEquals("overflowing child must receive tap", 1, childClicks)
        assertEquals("sibling behind must not receive tap", 0, siblingClicks)

        // Tap siblingBehind outside the overflowing child -> siblingBehind receives tap
        tap(root, 160f, 45f, startTime = 300L)
        assertEquals(1, childClicks)
        assertEquals(1, siblingClicks)
    }

    @Test
    fun tappingTranslatedOverflowingChildHitsChildInsteadOfSiblingBehind() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val siblingBehind = BakeView(activity)
        val parentBox = BakeView(activity)
        val overflowingChild = BakeView(activity)

        var siblingClicks = 0
        var childClicks = 0
        siblingBehind.isClickable = true
        siblingBehind.setOnClickListener { siblingClicks++ }
        overflowingChild.isClickable = true
        overflowingChild.setOnClickListener { childClicks++ }

        parentBox.addView(overflowingChild)
        root.addView(siblingBehind)
        root.addView(parentBox)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        siblingBehind.applyFrame(120, 0, 260, 80)
        parentBox.applyFrame(0, 0, 100, 80)
        overflowingChild.applyFrame(0, 0, 80, 60)
        // Shift child outside parent's right edge using transform translation
        overflowingChild.translationX = 140f

        tap(root, 180f, 30f)
        assertEquals("translated overflowing child must receive tap", 1, childClicks)
        assertEquals("sibling behind must not receive tap", 0, siblingClicks)
    }

    @Test
    fun overflowHiddenParentStillClipsHitTestingToItsBounds() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val siblingBehind = BakeView(activity)
        val clippedParent = BakeView(activity)
        val clippedChild = BakeView(activity)

        var siblingClicks = 0
        var childClicks = 0
        siblingBehind.isClickable = true
        siblingBehind.setOnClickListener { siblingClicks++ }
        clippedChild.isClickable = true
        clippedChild.setOnClickListener { childClicks++ }

        clippedParent.addView(clippedChild)
        root.addView(siblingBehind)
        root.addView(clippedParent)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        siblingBehind.applyFrame(0, 0, 200, 80)
        clippedParent.applyFrame(0, 100, 100, 140)
        clippedParent.applyVisual(0, 0f, 0f, 0f, 0f, 0f, 0, 1f, overflowClip = true, elevationPx = 0f)
        clippedChild.applyFrame(0, -80, 120, -30)

        tap(root, 50f, 45f)
        assertEquals("clipped child outside overflow:hidden parent must not be hit", 0, childClicks)
        assertEquals("sibling behind must receive tap when child is clipped", 1, siblingClicks)
    }

    /** The child fills the place of the tap, and its box has no height or no width there. */
    @Test
    fun anEmptyClippedBoxGivesNoTouchToItsChild() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        fun clipped() = BakeView(activity).apply {
            applyVisual(0, 0f, 0f, 0f, 0f, 0f, 0, 1f, overflowClip = true, elevationPx = 0f)
        }
        val boxes = listOf(
            Triple("no height", clipped(), 100 to 0),
            Triple("no width", clipped(), 0 to 100),
            Triple("a ScrollView without a height", BakeScroll(activity), 100 to 0),
        )
        for ((name, box, size) in boxes) {
            val root = BakeView(activity)
            val behind = BakeView(activity)
            val child = BakeView(activity)
            var behindClicks = 0
            var childClicks = 0
            behind.setOnClickListener { behindClicks++ }
            child.setOnClickListener { childClicks++ }
            box.addView(child)
            root.addView(behind)
            root.addView(box)
            activity.setContentView(root)
            root.applyFrame(0, 0, 300, 300)
            behind.applyFrame(0, 0, 200, 80)
            box.applyFrame(0, 0, size.first, size.second)
            child.applyFrame(0, 0, 120, 60)
            tap(root, 50f, 30f)
            assertEquals("$name: the child", 0, childClicks)
            assertEquals("$name: what is behind", 1, behindClicks)
        }
    }

    /** `overflow` clips at the padding edge: the border takes its touches, as in Chromium. */
    @Test
    fun aTouchOnTheBorderOfAClippingBoxDoesNotReachItsChild() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val clip = BakeView(activity)
        val child = BakeView(activity)
        var childClicks = 0
        child.isClickable = true
        child.setOnClickListener { childClicks++ }
        clip.addView(child)
        root.addView(clip)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        clip.applyFrame(0, 100, 100, 140)
        clip.applyVisual(0, 0f, 0f, 0f, 0f, 4f, -0x1000000, 1f, overflowClip = true, elevationPx = 0f)
        // The child covers the box and its border.
        child.applyFrame(0, 0, 100, 40)

        for ((i, point) in listOf(50f to 102f, 50f to 138f, 2f to 120f, 98f to 120f).withIndex()) {
            tap(root, point.first, point.second, startTime = 1000L * (i + 1))
            assertEquals("the border at $point", 0, childClicks)
        }
        tap(root, 50f, 120f, startTime = 9000L)
        assertEquals("inside the border", 1, childClicks)
    }

    @Test
    fun siblingInFrontOfOverflowingChildStillWinsInReversePaintOrder() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val parentBox = BakeView(activity)
        val overflowingChild = BakeView(activity)
        val frontSibling = BakeView(activity)

        var childClicks = 0
        var frontClicks = 0
        overflowingChild.isClickable = true
        overflowingChild.setOnClickListener { childClicks++ }
        frontSibling.isClickable = true
        frontSibling.setOnClickListener { frontClicks++ }

        parentBox.addView(overflowingChild)
        root.addView(parentBox)
        root.addView(frontSibling)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        parentBox.applyFrame(0, 100, 100, 140)
        overflowingChild.applyFrame(0, -80, 120, -30)
        frontSibling.applyFrame(0, 0, 200, 80)

        tap(root, 50f, 45f)
        assertEquals("later sibling in front must win over earlier parent's overflowing child", 1, frontClicks)
        assertEquals(0, childClicks)

        // Raise parentBox above frontSibling via zIndex -> now overflowingChild wins!
        parentBox.applyVisual(0, 0f, 0f, 0f, 0f, 0f, 0, 1f, overflowClip = false, elevationPx = 0f, zIndex = 10)
        tap(root, 50f, 45f, startTime = 300L)
        assertEquals(1, frontClicks)
        assertEquals("higher-z parent's overflowing child must win over lower-z sibling", 1, childClicks)
    }

    @Test
    fun pointerEventsNoneOnParentAllowsAutoChildAndNoneOnChildPassesThrough() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val host = BakeViewHost(
            context = activity,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val root = BakeView(activity)
        val siblingBehind = BakeView(activity)
        val parentBox = BakeView(activity)
        val overflowingChild = BakeView(activity)

        var siblingClicks = 0
        var parentClicks = 0
        var childClicks = 0
        siblingBehind.isClickable = true
        siblingBehind.setOnClickListener { siblingClicks++ }
        parentBox.isClickable = true
        parentBox.setOnClickListener { parentClicks++ }
        overflowingChild.isClickable = true
        overflowingChild.setOnClickListener { childClicks++ }

        parentBox.addView(overflowingChild)
        root.addView(siblingBehind)
        root.addView(parentBox)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        siblingBehind.applyFrame(0, 0, 200, 200)
        parentBox.applyFrame(0, 100, 100, 160)
        overflowingChild.applyFrame(0, -80, 100, -30)

        // Parent has pointer-events: none, child has pointer-events: auto
        host.setVisual(parentBox, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, 0, BORDER_STYLE_PASSES_POINTER_FLAG)
        host.setVisual(overflowingChild, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, 0, 0)

        // Tapping overflowing auto child hits child
        tap(root, 50f, 45f)
        assertEquals(1, childClicks)
        assertEquals(0, parentClicks)
        assertEquals(0, siblingClicks)

        // Tapping inside parentBox itself passes through to siblingBehind
        tap(root, 50f, 130f, startTime = 300L)
        assertEquals(1, childClicks)
        assertEquals(0, parentClicks)
        assertEquals(1, siblingClicks)

        // Now mark overflowingChild as pointer-events: none -> passes through to siblingBehind
        host.setVisual(overflowingChild, 0, 0f, 0f, 0f, 0f, 0f, 0, 1f, 0, 0f, 0, BORDER_STYLE_PASSES_POINTER_FLAG)
        tap(root, 50f, 45f, startTime = 600L)
        assertEquals(1, childClicks)
        assertEquals(2, siblingClicks)
    }

    @Test
    fun nestedOverflowingAncestorsAndScrollParentWorkCleanly() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        val siblingBehind = BakeView(activity)
        val grandParent = BakeView(activity)
        val parentBox = BakeView(activity)
        val deepChild = BakeView(activity)

        var siblingClicks = 0
        var deepClicks = 0
        siblingBehind.isClickable = true
        siblingBehind.setOnClickListener { siblingClicks++ }
        deepChild.isClickable = true
        deepChild.setOnClickListener { deepClicks++ }

        parentBox.addView(deepChild)
        grandParent.addView(parentBox)
        content.addView(siblingBehind)
        content.addView(grandParent)
        scroll.addView(content)
        activity.setContentView(scroll)

        scroll.applyFrame(0, 0, 300, 400)
        content.applyFrame(0, 0, 300, 1000)
        siblingBehind.applyFrame(0, 0, 200, 80)
        // Nested unclipped ancestors placed below siblingBehind
        grandParent.applyFrame(0, 150, 100, 180)
        parentBox.applyFrame(0, 50, 80, 70) // root y = 200..220
        // Deep child escapes both parentBox and grandParent into root [0, 20, 100, 70]
        deepChild.applyFrame(0, -180, 100, -130)

        tap(scroll, 50f, 45f)
        assertEquals("nested overflowing child inside BakeScroll must win", 1, deepClicks)
        assertEquals(0, siblingClicks)

        // Starting a vertical drag on the overflowing child should still let BakeScroll intercept & scroll!
        val slop = ViewConfiguration.get(activity).scaledTouchSlop
        val t0 = 500L
        val down = MotionEvent.obtain(t0, t0, MotionEvent.ACTION_DOWN, 50f, 45f, 0)
        val move1 = MotionEvent.obtain(t0, t0 + 16, MotionEvent.ACTION_MOVE, 50f, 45f - slop - 20f, 0)
        val move2 = MotionEvent.obtain(t0, t0 + 32, MotionEvent.ACTION_MOVE, 50f, 45f - slop - 60f, 0)
        val up = MotionEvent.obtain(t0, t0 + 48, MotionEvent.ACTION_UP, 50f, 45f - slop - 60f, 0)
        try {
            assertTrue(scroll.dispatchTouchEvent(down))
            assertTrue(scroll.dispatchTouchEvent(move1))
            assertTrue(scroll.dispatchTouchEvent(move2))
            assertTrue(scroll.dispatchTouchEvent(up))
        } finally {
            down.recycle()
            move1.recycle()
            move2.recycle()
            up.recycle()
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals("scroll drag must cancel click on overflowing child", 1, deepClicks)
        assertTrue("BakeScroll must scroll after intercepting drag on overflowing child", scroll.scrollY > 0)

        // Touch outside BakeScroll viewport bounds must be clipped by BakeScroll
        val outDown = MotionEvent.obtain(900L, 900L, MotionEvent.ACTION_DOWN, 50f, 450f, 0)
        try {
            assertFalse("BakeScroll must clip out-of-viewport touches", scroll.dispatchTouchEvent(outDown))
        } finally {
            outDown.recycle()
        }
    }

    @Test
    fun clickableParentWithOverflowingNonClickableBadgeFiresClickAndCancelsOnDragOff() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val siblingBehind = BakeView(activity)
        val button = BakeView(activity)
        val badge = BakeText(activity)

        var siblingClicks = 0
        var buttonClicks = 0
        siblingBehind.isClickable = true
        siblingBehind.setOnClickListener { siblingClicks++ }
        button.isClickable = true
        button.setOnClickListener { buttonClicks++ }

        button.addView(badge)
        root.addView(siblingBehind)
        root.addView(button)
        activity.setContentView(root)

        root.applyFrame(0, 0, 300, 300)
        siblingBehind.applyFrame(0, 0, 200, 80)
        // Clickable button is below siblingBehind; its non-clickable badge overflows upward over siblingBehind
        button.applyFrame(0, 100, 100, 140)
        badge.applyFrame(0, -80, 100, -40)

        // Tapping the overflowing badge must click the parent button, not siblingBehind
        tap(root, 50f, 40f)
        assertEquals("clickable parent must fire click on overflowing non-clickable child", 1, buttonClicks)
        assertEquals("sibling behind must not receive tap", 0, siblingClicks)

        // Pressing on the overflowing badge and dragging far away before releasing must cancel the click
        val t0 = 500L
        val down = MotionEvent.obtain(t0, t0, MotionEvent.ACTION_DOWN, 50f, 40f, 0)
        val moveOut = MotionEvent.obtain(t0, t0 + 16, MotionEvent.ACTION_MOVE, 260f, 260f, 0)
        val upOut = MotionEvent.obtain(t0, t0 + 32, MotionEvent.ACTION_UP, 260f, 260f, 0)
        try {
            assertTrue(root.dispatchTouchEvent(down))
            root.dispatchTouchEvent(moveOut)
            root.dispatchTouchEvent(upOut)
        } finally {
            down.recycle()
            moveOut.recycle()
            upOut.recycle()
        }
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals("dragging off overflowing badge must cancel click", 1, buttonClicks)

        // If the overflowing badge has pointer-events: none, it must pass through to siblingBehind
        BakePointerPassThrough.set(badge, true)
        tap(root, 50f, 40f, startTime = 900L)
        assertEquals(1, buttonClicks)
        assertEquals(1, siblingClicks)
    }

    @Test
    fun noStraySelfDispatchAfterDeclinedDownOrDetachedTarget() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val scroll = BakeScroll(activity)
        val content = BakeView(activity)
        val child = BakeView(activity)
        var selfTouches = 0
        content.setOnTouchListener { _, ev ->
            selfTouches++
            ev.actionMasked != MotionEvent.ACTION_DOWN
        }
        child.isClickable = true
        content.addView(child)
        scroll.addView(content)
        activity.setContentView(scroll)

        scroll.applyFrame(0, 0, 300, 300)
        content.applyFrame(0, 0, 300, 1200)
        child.applyFrame(0, 0, 100, 100)

        // 1. Declined ACTION_DOWN on content must NOT dispatch subsequent MOVE/UP to content
        val down1 = MotionEvent.obtain(100L, 100L, MotionEvent.ACTION_DOWN, 200f, 200f, 0)
        val move1 = MotionEvent.obtain(100L, 116L, MotionEvent.ACTION_MOVE, 200f, 210f, 0)
        val up1 = MotionEvent.obtain(100L, 132L, MotionEvent.ACTION_UP, 200f, 210f, 0)
        try {
            assertFalse(content.dispatchTouchEvent(down1))
            assertEquals(1, selfTouches)
            assertFalse(content.dispatchTouchEvent(move1))
            assertFalse(content.dispatchTouchEvent(up1))
            assertEquals("no stray MOVE/UP after declined DOWN", 1, selfTouches)
        } finally {
            down1.recycle()
            move1.recycle()
            up1.recycle()
        }

        // 2. Active child detached mid-gesture must NOT fall through to parent's self handler
        val down2 = MotionEvent.obtain(300L, 300L, MotionEvent.ACTION_DOWN, 50f, 50f, 0)
        val move2 = MotionEvent.obtain(300L, 316L, MotionEvent.ACTION_MOVE, 50f, 55f, 0)
        val up2 = MotionEvent.obtain(300L, 332L, MotionEvent.ACTION_UP, 50f, 55f, 0)
        try {
            assertTrue(content.dispatchTouchEvent(down2))
            content.removeView(child)
            assertFalse(content.dispatchTouchEvent(move2))
            assertFalse(content.dispatchTouchEvent(up2))
            assertEquals("no stray self-dispatch after target detached", 1, selfTouches)
        } finally {
            down2.recycle()
            move2.recycle()
            up2.recycle()
        }

        // 3. Direct MOVE on BakeScroll without ACTION_DOWN must not scroll
        val strayMove = MotionEvent.obtain(500L, 516L, MotionEvent.ACTION_MOVE, 150f, 20f, 0)
        try {
            assertFalse(scroll.dispatchTouchEvent(strayMove))
            assertEquals(0, scroll.scrollY)
        } finally {
            strayMove.recycle()
        }
    }

    @Test
    fun siblingRemovalDuringActionDownDoesNotCrash() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = BakeView(activity)
        val backChild = BakeView(activity)
        val middleChild = BakeView(activity)
        // Pass-through front container whose ACTION_DOWN removes middleChild and lets dispatch continue.
        val frontChild = object : BakeView(activity) {
            override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
                if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
                    root.removeView(middleChild)
                }
                return super.dispatchTouchEvent(ev)
            }
        }.apply {
            passesPointerThrough = true
        }

        var backClicks = 0
        backChild.isClickable = true
        backChild.setOnClickListener { backClicks++ }

        root.addView(backChild)
        root.addView(middleChild)
        root.addView(frontChild)
        activity.setContentView(root)

        root.applyFrame(0, 0, 200, 200)
        backChild.applyFrame(0, 0, 200, 200)
        middleChild.applyFrame(0, 0, 200, 200)
        frontChild.applyFrame(0, 0, 200, 200)

        tap(root, 50f, 50f)
        assertEquals("remaining back child must receive tap safely after sibling removal", 1, backClicks)
    }

    @Test
    fun modalDialogContainerRoutesOverflowingChildBeforeBackdrop() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val backdrop = android.view.View(activity)
        val modal = BakeModalView(activity)
        val overflowingClose = BakeView(activity)

        var backdropClicks = 0
        var closeClicks = 0
        backdrop.isClickable = true
        backdrop.setOnClickListener { backdropClicks++ }
        overflowingClose.isClickable = true
        overflowingClose.setOnClickListener { closeClicks++ }

        modal.addView(overflowingClose)
        val presses = mutableListOf<Triple<Float, Float, BakePressSurface?>>()
        val density = activity.resources.displayMetrics.density
        val container = BakeModalDialogContainer(
            context = activity,
            backdrop = backdrop,
            hoistedViewProvider = { modal },
            activePress = BakeActivePress(8, {}) { x, y, surface -> presses.add(Triple(x, y, surface)) },
        )
        container.addView(backdrop)
        container.addView(modal)
        activity.setContentView(container)

        container.layout(0, 0, 400, 800)
        // Modal sits centered at [50, 200, 350, 500]; close button overflows above modal at root [310, 160, 360, 210]
        modal.applyFrame(50, 200, 350, 500)
        overflowingClose.applyFrame(260, -40, 310, 10)

        // Tap overflowing portion of close button (y = 175 is outside modal [200..500], over backdrop)
        tap(container, 330f, 175f)
        assertEquals(
            listOf(Triple(280f / density, -25f / density, BakePressSurface.MODAL), Triple(280f / density, -25f / density, BakePressSurface.RELEASE)),
            presses,
        )
        assertEquals("overflowing modal child must receive tap", 1, closeClicks)
        assertEquals("modal backdrop must not steal tap from overflowing child", 0, backdropClicks)

        // Tap exposed backdrop far from modal
        tap(container, 20f, 20f, startTime = 400L)
        assertEquals(1, closeClicks)
        assertEquals(1, backdropClicks)
    }
}
