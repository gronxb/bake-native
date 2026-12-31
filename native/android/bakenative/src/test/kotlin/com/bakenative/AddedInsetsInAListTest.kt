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
 * A card of 200 dp in a Compose list, under a bar of 48 px that the window reports, or that only the host adds with a
 * listener above the list, for example for a status bar that is hidden. The list cuts the insets by place, as Compose
 * does. Both bars must give the same page, except for the one limit at the end.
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

    /** The top bar that the window reports, px. */
    private var reported = 0

    /** The top bar that the host gives to the list, px. */
    private var given = 0

    private fun bars(top: Int) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, top, 0, 0))
        .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 96))
        .build()

    /** What the list hands to a view at [top]: without what lies between the view and the window's edge. */
    private fun givenAt(top: Int): WindowInsets {
        val below = WINDOW - (top + CARD)
        return bars(top = given).inset(0, top.coerceAtLeast(0), 0, below.coerceAtLeast(0))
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
        setViewRootWindowInsets(root, bars(top = reported))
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
        return nowAt(top)
    }

    private fun nowAt(top: Int): String {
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

    /** The card is scrolled content: its page does not change with the place where the finger stops. */
    private fun assertKeepsItsPage() {
        show()
        val stops = listOf(CLEAR, HALF_UNDER, PARTLY_ABOVE, CLEAR)
        val kept = stops.map { "at $it: page 200.0 dp, safe area 0 px, layouts 0" }
        assertEquals(kept.joinToString("\n"), stops.map(::restAt).joinToString("\n"))
    }

    @Test
    fun aCardKeepsItsPageUnderABarThatTheWindowReports() {
        reported = BAR
        given = BAR
        assertKeepsItsPage()
    }

    @Test
    fun aCardKeepsItsPageUnderABarThatOnlyTheHostAdds() {
        given = BAR
        assertKeepsItsPage()
    }

    /** The bar appears while nothing moves. */
    private fun barAppearsAt(top: Int, inTheWindow: Boolean): String {
        show()
        val before = restAt(top)
        given = BAR
        if (inTheWindow) reported = BAR
        moveTo(top)
        return before + "\n" + nowAt(top)
    }

    private val heardAtTheTop = "at 0: page 200.0 dp, safe area 0 px, layouts 0\nat 0: page 176.0 dp, safe area 48 px, layouts 1"

    @Test
    fun aBarThatTheWindowShowsAtRestIsHeard() = assertEquals(heardAtTheTop, barAppearsAt(0, inTheWindow = true))

    @Test
    fun aBarThatOnlyTheHostShowsAtRestIsHeard() = assertEquals(heardAtTheTop, barAppearsAt(0, inTheWindow = false))

    /** Half under the bar, new bars are read as at a first place: the page gives up what the bar covers. */
    private val heardHalfUnder = "at 16: page 200.0 dp, safe area 0 px, layouts 0\nat 16: page 184.0 dp, safe area 32 px, layouts 1"

    @Test
    fun aBarThatTheWindowShowsAtRestIsHeardHalfUnderIt() =
        assertEquals(heardHalfUnder, barAppearsAt(HALF_UNDER, inTheWindow = true))

    /**
     * Known limit: this page should have 184 dp and 32 px, as under a bar of the window. The root gets only "32", which
     * is a bar of 48 px that a Compose list has cut by place, or a bar of 32 px that a plain host has not cut. The
     * window reports no bar that could tell which, so the root cuts it by its place once more: 32 - 16.
     *
     * It ends with the next rest at [next].
     */
    private fun assertCutTwiceUntilItRestsAt(next: Int, right: String) {
        val limit = "at 16: page 200.0 dp, safe area 0 px, layouts 0\nat 16: page 192.0 dp, safe area 16 px, layouts 1"
        val pages = barAppearsAt(HALF_UNDER, inTheWindow = false) + "\n" + restAt(next)
        assertEquals("$limit\n$right", pages)
    }

    @Test
    fun aBarOfTheHostThatAppearsHalfOverACardIsCutTwiceUntilTheCardIsClear() =
        assertCutTwiceUntilItRestsAt(CLEAR, "at 120: page 200.0 dp, safe area 0 px, layouts 1")

    @Test
    fun aBarOfTheHostThatAppearsHalfOverACardIsCutTwiceUntilTheCardIsAtTheEdge() =
        assertCutTwiceUntilItRestsAt(0, "at 0: page 176.0 dp, safe area 48 px, layouts 1")

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
        const val REST_FRAMES = 5
        const val WINDOW = 1400
        const val CARD = 400
        const val BAR = 48
        const val START = 160
        const val CLEAR = 120
        const val HALF_UNDER = 16
        const val PARTLY_ABOVE = -96
    }
}
