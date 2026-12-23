package com.bakenative

import android.content.Context
import android.graphics.Insets
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/**
 * A card of 200 dp in a Compose list. The status bar is hidden, so the window reports none, but the host keeps its
 * 48 px free with a listener above the list. The list cuts those insets by place, as Compose does.
 *
 * It uses nothing that `main` does not have, so that both sides can be measured. The message has all numbers.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "w400dp-h700dp-xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class AddedInsetsInAListTest {
    private class Stage(context: Context) : FrameLayout(context) {
        var childTop = START

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val child = getChildAt(0) ?: return
            child.layout(0, childTop, child.measuredWidth, childTop + child.measuredHeight)
        }
    }

    private val controller = Robolectric.buildActivity(PlainActivity::class.java).setup()
    private val activity = controller.get()
    private val looper = shadowOf(activity.mainLooper)
    private val stage = Stage(activity)
    private val slot = FrameLayout(activity)
    private lateinit var root: BakeNativeRootView

    private fun bars(top: Int) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, top, 0, 0))
        .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 96))
        .build()

    /** What the list hands to a view at [top]: without what lies between the view and the window's edge. */
    private fun givenAt(top: Int): WindowInsets {
        val below = WINDOW - (top + CARD)
        return bars(top = ADDED).inset(0, top.coerceAtLeast(0), 0, below.coerceAtLeast(0))
    }

    private fun frames(count: Int) = repeat(count) { looper.idleFor(FRAME) }

    private fun place() = IntArray(2).also { root.getLocationInWindow(it) }[1]

    private fun show() {
        NativeCalls.reset()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        root.hermesStarted = true
        slot.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        stage.addView(slot, FrameLayout.LayoutParams(MATCH_PARENT, CARD))
        stage.setOnApplyWindowInsetsListener { _, _ -> givenAt(stage.childTop) }
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        activity.setContentView(stage)
        moveTo(START)
        frames(REST_FRAMES)
        assertEquals("SETUP: height of the window", WINDOW, root.rootView.height)
        NativeCalls.take()
    }

    private fun moveTo(top: Int) {
        stage.childTop = top
        slot.layout(0, top, slot.width, top + slot.height)
        setViewRootWindowInsets(root, bars(top = 0))
        root.dispatchApplyWindowInsets(givenAt(top))
    }

    /** Moves the card by 8 px in every frame, lets it rest, and tells what the page has then. */
    private fun restAt(top: Int): String {
        val from = place()
        val step = if (top < from) -8 else 8
        for (at in IntProgression.fromClosedRange(from + step, top, step)) {
            moveTo(at)
            frames(1)
        }
        frames(REST_FRAMES)
        assertEquals("SETUP: place", top, place())
        val layouts = NativeCalls.take().count { "commit" in it }
        return "at $top: page ${root.viewportDpForTest.second} dp, safe area ${root.windowSafeTopPx} px, layouts $layouts"
    }

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    /** The rule of a card in every other list: it is scrolled content, so its page does not change with its place. */
    @Test
    fun aCardKeepsItsPageAlsoWhenTheHostAddsInsetsAboveTheList() {
        show()
        val seen = listOf(CLEAR, HALF_UNDER, PARTLY_ABOVE, CLEAR).map(::restAt)
        val kept = listOf(CLEAR, HALF_UNDER, PARTLY_ABOVE, CLEAR).map { "at $it: page 200.0 dp, safe area 0 px, layouts 0" }
        assertEquals(kept.joinToString("\n"), seen.joinToString("\n"))
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
        const val REST_FRAMES = 5
        const val WINDOW = 1400
        const val CARD = 400
        const val ADDED = 48
        const val START = 160
        const val CLEAR = 120
        const val HALF_UNDER = 16
        const val PARTLY_ABOVE = -96
    }
}
