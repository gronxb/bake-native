package com.bakenative

import android.content.Context
import android.graphics.Insets
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowInsets
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.util.ReflectionHelpers
import java.time.Duration

/**
 * A root that something else moves, with no new size: a scrolling list, a bottom sheet, a screen that
 * slides in. Nothing reaches the page while it moves. At rest it hears at most once of the bars that
 * cover it, and only when its edge lies on the window's edge or a bar no longer touches it.
 *
 * The window is 800 x 1400 px (400 x 700 dp) with a status bar of 48 px and a navigation bar of 96 px.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [34],
    qualifiers = "w400dp-h700dp-xhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
class MovedRootInsetsTest {
    /** Keeps its child where it was last put, as a list, a sheet or Compose does in a layout of its own. */
    private class Stage(context: Context) : FrameLayout(context) {
        var childTop = 0

        /** BottomSheetBehavior lays its sheet out at the top in every layout, then moves it to its place. */
        var laysOutAtTheTopFirst = false

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            val child = getChildAt(0) ?: return
            val top = if (laysOutAtTheTopFirst) 0 else childTop
            child.layout(0, top, child.measuredWidth, top + child.measuredHeight)
            child.offsetTopAndBottom(childTop - top)
        }
    }

    private class Slot(context: Context) : FrameLayout(context) {
        /** What a RecyclerView does with a row while it lays out: the row leaves its parent, not the window. */
        fun takeOutAndPutBack(row: View) {
            detachViewFromParent(row)
            attachViewToParent(row, 0, row.layoutParams)
        }
    }

    private val controller = Robolectric.buildActivity(PlainActivity::class.java).setup()
    private val activity = controller.get()
    private val looper = shadowOf(activity.mainLooper)
    private val stage = Stage(activity)
    private val slot = Slot(activity)
    private lateinit var root: BakeNativeRootView
    private var bars = bars(keyboard = 0)

    private fun bars(keyboard: Int) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.statusBars(), Insets.of(0, 48, 0, 0))
        .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 96))
        .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, keyboard))
        .build()

    /** The height of the page (dp) in every frame that was drawn. */
    private val pictures = mutableListOf<Float>()

    /** The commits that the draw listeners of the root made, for every frame. */
    private val commitsBeforeDraw = mutableListOf<Int>()

    /** Where the root was in the window in every frame that was drawn. */
    private val placesDrawn = mutableListOf<Int>()

    private fun commits() = NativeCalls.log.count { it.startsWith("commit") }

    /** Shows a root of [height] px at [top], and checks the page it starts with, from its first picture on. */
    private fun show(top: Int, height: Int, pageDp: Float) {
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
        stage.childTop = top
        stage.addView(slot, FrameLayout.LayoutParams(MATCH_PARENT, height))
        stage.setOnApplyWindowInsetsListener { _, _ -> bars }
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        var commitsOfLayout = 0
        // A view hands its listeners over before its children are attached, so this one runs first.
        stage.viewTreeObserver.addOnPreDrawListener { commitsOfLayout = commits(); true }
        activity.setContentView(stage)
        // Added after the listener of the root, so it sees what the frame shows.
        stage.viewTreeObserver.addOnPreDrawListener {
            commitsBeforeDraw.add(commits() - commitsOfLayout)
            placesDrawn.add(placeOfRoot())
            pictures.add(root.viewportDpForTest.second)
        }
        stage.dispatchApplyWindowInsets(bars)
        frames(5)
        assertEquals("pages in the first pictures", listOf(pageDp), pictures.distinct())
        assertEquals("height of the window", 1400, root.rootView.height)
        assertEquals("place of the root", top, placeOfRoot())
        assertEquals(400f to pageDp, root.viewportDpForTest)
        NativeCalls.take()
    }

    private fun placeOfRoot() = IntArray(2).also { root.getLocationInWindow(it) }[1]

    private fun frames(count: Int) = repeat(count) { looper.idleFor(FRAME) }

    // --- who moves the root ----------------------------------------------------------------------

    /**
     * Compose, for a list, `offset`, `AnimatedVisibility` or a new sibling: it lays its holder out at
     * the new place and dispatches insets to the view when that place changed. The view itself keeps
     * its bounds, so it gets no layout.
     */
    private fun compose(top: Int) {
        stage.childTop = top
        slot.layout(0, top, slot.width, top + slot.height)
        root.dispatchApplyWindowInsets(bars)
    }

    /**
     * As [compose], with the insets that Compose 1.11 really gives: without what lies between its view and the window's
     * edge. The window itself goes on reporting its full bars.
     */
    private fun composeByPlace(top: Int) {
        stage.childTop = top
        slot.layout(0, top, slot.width, top + slot.height)
        val below = root.rootView.height - (top + slot.height)
        setViewRootWindowInsets(root, bars)
        root.dispatchApplyWindowInsets(bars.inset(0, top.coerceAtLeast(0), 0, below.coerceAtLeast(0)))
    }

    /** BottomSheetBehavior: no layout, no insets. */
    private fun offset(top: Int) {
        stage.childTop = top
        slot.offsetTopAndBottom(top - slot.top)
    }

    /**
     * A ScrollView: no layout, no insets, and the bounds of its children stay. A device draws after every step of a
     * scroll. Here that was seen to be missing in some frames, so this asks the window for the draw, not for a layout.
     */
    private fun scroll(top: Int) {
        stage.scrollTo(0, stage.childTop - top)
        ReflectionHelpers.callInstanceMethod<Any?>(stage.rootView.parent, "invalidate")
    }

    private fun move(places: Iterable<Int>, to: (Int) -> Unit) {
        for (place in places) {
            to(place)
            frames(1)
            assertEquals("place of the root", place, placeOfRoot())
            assertEquals("while it moves, at $place", emptyList<String>(), NativeCalls.take())
        }
    }

    private fun atRest(): List<String> {
        frames(REST_FRAMES)
        return NativeCalls.take()
    }

    private fun once(pageDp: Float): List<String> {
        val size = "400.0 x $pageDp"
        return listOf("commit $size", "resize $size", "safeArea $size")
    }

    private val nothing = emptyList<String>()

    @After
    fun tearDown() {
        root.nativeHandle = 0L
        root.destroy()
        controller.pause().stop().destroy()
        NativeCalls.reset()
    }

    // --- lists -----------------------------------------------------------------------------------

    @Test
    fun aCardInAComposeListHearsNothingWhileItPassesTheBarInBothDirections() {
        show(top = 160, height = 400, pageDp = 200f)
        move(140 downTo -440 step 20, ::compose)
        assertEquals("above the window", nothing, atRest())
        move(-420..160 step 20, ::compose)
        assertEquals("back", nothing, atRest())
        // Half under the bar it keeps what it has, as a plain view in a list does.
        move(140 downTo -100 step 20, ::compose)
        assertEquals("half under the bar", nothing, atRest())
        assertEquals(400f to 200f, root.viewportDpForTest)
    }

    /** The first insets of Compose come after the layout of the root, and no other layout follows while the list scrolls. */
    @Test
    fun aCardInAComposeListThatGivesInsetsByPlaceHearsNothingAtEightPixelsAFrame() {
        for (start in listOf(160, 48)) {
            if (start == 160) show(top = start, height = 400, pageDp = 200f)
            composeByPlace(start)
            assertEquals("at rest at $start", nothing, atRest())
            move(start - 8 downTo -440 step 8, ::composeByPlace)
            assertEquals("above the window, from $start", nothing, atRest())
            move(-432..start step 8, ::composeByPlace)
            assertEquals("back at $start", nothing, atRest())
        }
        move(40 downTo -96 step 8, ::composeByPlace)
        assertEquals("half under the bar", nothing, atRest())
        assertEquals(400f to 200f, root.viewportDpForTest)
    }

    @Test
    fun aCardInAListOfPlainViewsHearsNothingInBothDirections() {
        show(top = 160, height = 400, pageDp = 200f)
        move(140 downTo -440 step 20, ::scroll)
        assertEquals("above the window", nothing, atRest())
        move(-420..160 step 20, ::scroll)
        assertEquals("back", nothing, atRest())
        move(140 downTo -100 step 20, ::scroll)
        assertEquals("half under the bar", nothing, atRest())
        assertEquals(400f to 200f, root.viewportDpForTest)
    }

    @Test
    fun theFirstCardOfAListIsRightAtTheTopAndAwayFromIt() {
        show(top = 0, height = 400, pageDp = 176f)
        // Away and back without a rest between.
        move((-20 downTo -300 step 20) + (-280..0 step 20), ::compose)
        assertEquals("away and back", nothing, atRest())
        move(-20 downTo -500 step 20, ::compose)
        assertEquals("above the window", once(200f), atRest())
        move(-480..0 step 20, ::compose)
        assertEquals("at the top again", once(176f), atRest())
    }

    @Test
    fun aMovementSoSlowThatThePlaceRepeatsHearsNothingOffTheWindowsEdge() {
        show(top = 60, height = 400, pageDp = 200f)
        // Places are whole pixels: a third of a pixel a frame shows the same place three times.
        move((59 downTo 20).flatMap { place -> List(3) { place } }, ::compose)
        assertEquals(nothing, atRest())
        assertEquals(400f to 200f, root.viewportDpForTest)
    }

    // --- sheets ----------------------------------------------------------------------------------

    @Test
    fun aBottomSheetIsClearOfTheStatusBarAtFullHeightAndGivesTheSpaceBack() {
        // The end of the sheet lies below the window, so the navigation bar covers its page all the time.
        show(top = 800, height = 1400, pageDp = 652f)
        move(760 downTo 0 step 40, ::offset)
        assertEquals("full height", once(628f), atRest())
        move(40..800 step 40, ::offset)
        assertEquals("collapsed", once(652f), atRest())
    }

    @Test
    fun aSheetThatIsDraggedWithPausesCommitsOnlyWhereItsBarsReallyChange() {
        show(top = 800, height = 1400, pageDp = 652f)
        val stops = listOf(400, 20, 0, 30, 0, 400, 20, 800)
        val sent = mutableListOf<Pair<Int, Int>>()
        var place = 800
        for (stop in stops) {
            val step = if (stop < place) -10 else 10
            move(IntProgression.fromClosedRange(place + step, stop, step), ::offset)
            place = stop
            sent.add(stop to atRest().count { it.startsWith("commit") })
        }
        // At 30 the bar still covers a part of the sheet, so it keeps what it had at 0.
        assertEquals(listOf(400 to 0, 20 to 0, 0 to 1, 30 to 0, 0 to 0, 400 to 1, 20 to 0, 800 to 0), sent)
        assertEquals(400f to 652f, root.viewportDpForTest)
    }

    /** A Material sheet lays its content out at the window's top, then moves it right below the status bar. */
    @Test
    fun aSheetThatRestsRightBelowTheStatusBarGivesTheTopBack() {
        show(top = 0, height = 1400, pageDp = 628f)
        move(listOf(48), ::offset)
        // Its end lies below the window. The bar still covers it there, so that side stays.
        assertEquals(once(652f), atRest())
    }

    /** What the page gets at a place must not depend on where the sheet was before. */
    @Test
    fun aSheetThatWasHiddenGetsTheSpaceOfTheNavigationBarBelowTheStatusBar() {
        show(top = 1400, height = 1400, pageDp = 700f)
        move((1360 downTo 80 step 40) + 48, ::offset)
        assertEquals("place of the root", 48, placeOfRoot())
        assertEquals(once(652f), atRest())
    }

    @Test
    fun aSheetThatStartsBelowTheStatusBarHasTheSpaceOfTheNavigationBarWhereverItStops() {
        show(top = 48, height = 1400, pageDp = 652f)
        move(88..688 step 40, ::offset)
        assertEquals("half open", nothing, atRest())
        move(648 downTo 48 step 40, ::offset)
        assertEquals("at full height again", nothing, atRest())
        assertEquals(400f to 652f, root.viewportDpForTest)
    }

    @Test
    fun aSheetThatItsHostMovesInItsFirstLayoutIsRightInItsFirstPicture() {
        stage.laysOutAtTheTopFirst = true
        show(top = 800, height = 1400, pageDp = 652f)
        assertFalse("waits for a rest", waitsForAFrame())
        assertEquals("commits before the first draw", 1, commitsBeforeDraw.first())
        assertEquals("commits before the next draws", 0, commitsBeforeDraw.drop(1).sum())
    }

    /**
     * The host animates the height of its sheet: it grows from the window's lower edge, and only the
     * navigation bar covers it in every frame. The top of the window, where each layout starts, must
     * reach neither the page nor JavaScript.
     */
    @Test
    fun aSheetThatIsResizedInEveryFrameCommitsOnceAFrame() {
        stage.laysOutAtTheTopFirst = true
        show(top = 1000, height = 400, pageDp = 152f)
        val heights = (420..800 step 20).toList()
        assertEquals(20, heights.size)
        val sent = heights.map { height ->
            stage.childTop = 1400 - height
            slot.layoutParams = slot.layoutParams.apply { this.height = height }
            // One draws the new height, the other shows that nothing follows.
            frames(2)
            NativeCalls.take()
        }
        val expected = heights.map { height ->
            val size = "400.0 x ${(height - 96) / 2f}"
            listOf("commit $size", "resize $size")
        }
        assertEquals(expected, sent)
        assertEquals("at rest", nothing, atRest())
    }

    /** The listener commits here, and still lets the frame be drawn. */
    @Test
    fun aCorrectionBeforeTheDrawNeverCancelsTheDraw() {
        show(top = 800, height = 1400, pageDp = 652f)
        root.windowBars = BakeWindowBars(
            windowPx = intArrayOf(0, 0, 48, 0), reportedPx = intArrayOf(0, 0, 48, 0), givenPx = intArrayOf(0, 0, 48, 0), fresh = false,
        )
        val top = placeOf(0, 0)
        root.placeWatch.placement.readsAtOnce(top, root.width, root.height, 800, 1400, newBars = true)
        assertTrue(root.placeWatch.onPreDraw())
        assertEquals(once(676f), NativeCalls.take())
        assertTrue(root.placeWatch.onPreDraw())
        assertEquals("only once", nothing, NativeCalls.take())
    }

    /** Nothing is read in the layout of such a list, so nothing is checked before the draw. */
    @Test
    fun aRootThatOnlyScrollsNeverCommitsBeforeTheDraw() {
        show(top = 160, height = 400, pageDp = 200f)
        commitsBeforeDraw.clear()
        placesDrawn.clear()
        val places = (140 downTo -440 step 20) + (-420..160 step 20)
        move(places, ::scroll)
        // One frame for every place, so each of them shows the root where it was not before.
        assertEquals("places in the drawn frames", places, placesDrawn.toList())
        atRest()
        assertEquals("commits before the draws", 0, commitsBeforeDraw.sum())
    }

    /** The same layout runs again for new bars, when the root was already shown. */
    @Test
    fun aSheetThatItsHostMovesInALaterLayoutNeverShowsTheInsetsOfTheTop() {
        stage.laysOutAtTheTopFirst = true
        show(top = 800, height = 1400, pageDp = 652f)
        pictures.clear()
        bars = WindowInsets.Builder(bars)
            .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 48)).build()
        stage.dispatchApplyWindowInsets(bars)
        stage.requestLayout()
        frames(REST_FRAMES)
        assertEquals("place of the root", 800, placeOfRoot())
        assertEquals(listOf(676f), pictures.distinct())
    }

    /** The size of the page stays, so only `env(safe-area-inset-*)` changes. The order is the same. */
    @Test
    fun anEdgeToEdgeRootHearsOfItsBarsInTheSameOrder() {
        show(top = 1400, height = 1400, pageDp = 700f)
        root.ignoresSafeArea = true
        frames(5)
        NativeCalls.take()
        move(1360 downTo 0 step 40, ::offset)
        assertEquals(once(700f), atRest())
    }

    @Test
    fun newBarsAreAppliedAtOnceAlsoWhileTheRootMoves() {
        show(top = 800, height = 1400, pageDp = 652f)
        move(760 downTo 400 step 40, ::offset)
        bars = WindowInsets.Builder(bars)
            .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, 48)).build()
        setViewRootWindowInsets(root, bars)
        stage.dispatchApplyWindowInsets(bars)
        frames(1)
        assertEquals(once(676f), NativeCalls.take())
    }

    // --- screens that slide in, and cards that are pushed down -------------------------------------

    @Test
    fun aFullScreenRootThatComposeSlidesInHearsOfItsBarsOnce() {
        show(top = 1400, height = 1400, pageDp = 700f)
        move(1360 downTo 0 step 40, ::compose)
        assertEquals(once(628f), atRest())
    }

    @Test
    fun aCardFirstPlacedUnderTheBarGivesTheSpaceBackWhenComposePushesItDown() {
        show(top = 0, height = 400, pageDp = 176f)
        move(listOf(240), ::compose)
        assertEquals(once(200f), atRest())
    }

    @Test
    fun aCardFirstPlacedUnderTheBarGivesTheSpaceBackWhenAPlainLayoutPushesItDown() {
        show(top = 0, height = 400, pageDp = 176f)
        stage.childTop = 240
        stage.requestLayout()
        val sent = atRest()
        assertEquals("place of the root", 240, placeOfRoot())
        assertEquals(once(200f), sent)
    }

    // --- a root that comes back after it left the window while it moved -----------------------------

    /**
     * Takes the root out of the window and puts it back at [top]. Today the detach destroys the root, so
     * this gives back what a root that outlives it (#739) still has: its document and its bars.
     */
    private fun leaveAndComeBackAlive(top: Int) {
        val held = root.windowBars
        slot.removeView(root)
        root.nativeHandle = 1L
        root.windowBars = held
        stage.childTop = top
        slot.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    /** Without what the page hears of leaving the window and coming back. */
    private fun atRestInTheWindow() = atRest().filterNot { it.startsWith("__bake") }

    @Test
    fun aRootThatComesBackAfterItLeftWhileMovingStillHearsOfItsBars() {
        show(top = 800, height = 1400, pageDp = 652f)
        move(760 downTo 400 step 40, ::offset)
        leaveAndComeBackAlive(top = 600)
        assertEquals("back, where no bar changes", nothing, atRestInTheWindow())
        assertEquals("place of the root", 600, placeOfRoot())
        move(560 downTo 0 step 40, ::offset)
        assertEquals("full height", once(628f), atRest())
    }

    @Test
    fun aRootThatComesBackAtAnotherPlaceHearsOnceOfTheBarsThere() {
        show(top = 800, height = 1400, pageDp = 652f)
        move(760 downTo 400 step 40, ::offset)
        leaveAndComeBackAlive(top = 0)
        assertEquals(once(628f), atRestInTheWindow())
        assertFalse(waitsForAFrame())
    }

    @Test
    fun aRootThatComesBackAtTheSamePlaceHearsNothingAndNoticesTheNextMovement() {
        show(top = 800, height = 1400, pageDp = 652f)
        move(760 downTo 400 step 40, ::offset)
        leaveAndComeBackAlive(top = 400)
        assertEquals("back", nothing, atRestInTheWindow())
        assertFalse(waitsForAFrame())
        move(360 downTo 0 step 40, ::offset)
        assertEquals("full height", once(628f), atRest())
    }

    /**
     * A decision, not an accident: it was shown before, so it keeps its page until it rests, for about
     * two frames. A list that takes a row out and back in would change its page at every return.
     */
    @Test
    fun aRootThatLeftAtRestHearsOnceOfTheBarsAtItsNewPlace() {
        show(top = 0, height = 400, pageDp = 176f)
        pictures.clear()
        leaveAndComeBackAlive(top = 240)
        assertEquals(once(200f), atRestInTheWindow())
        assertEquals("pages in the pictures", listOf(176f, 200f), pictures.distinct())
        assertTrue("pictures with the old page: $pictures", pictures.count { it == 176f } <= 3)
    }

    // --- the keyboard ------------------------------------------------------------------------------

    /**
     * Moves a full-height root to the top of the window. A keyboard of 600 px opens after [before], and
     * the rest of the movement is [after]. Returns what the page was told of it.
     */
    private fun keyboardDuringASlide(before: Iterable<Int>, after: Iterable<Int>): List<Double> {
        before.forEach { offset(it); frames(1) }
        bars = bars(keyboard = 600)
        stage.dispatchApplyWindowInsets(bars)
        after.forEach { offset(it); frames(1) }
        frames(REST_FRAMES)
        return NativeCalls.keyboard.toList()
    }

    // At rest the keyboard covers 600 px of the root, and the page ends 96 px above the root's end.
    @Test
    fun aKeyboardThatOpensWhileTheRootSlidesUpCoversWhatItCoversAtRest() {
        show(top = 800, height = 1400, pageDp = 652f)
        val told = keyboardDuringASlide(760 downTo 400 step 40, 360 downTo 0 step 40)
        assertTrue("too much during the slide: $told", told.first() > 252.0)
        assertEquals("events $told", 2, told.size)
        assertEquals(252.0, told.last(), 0.01)
    }

    @Test
    fun aKeyboardThatOpensWhileTheRootSlidesDownCoversWhatItCoversAtRest() {
        show(top = -400, height = 1400, pageDp = 676f)
        val told = keyboardDuringASlide(-360..-200 step 40, -160..0 step 40)
        assertTrue("too little during the slide: $told", told.first() < 252.0)
        assertEquals("events $told", 2, told.size)
        assertEquals(252.0, told.last(), 0.01)
    }

    // --- the listener that notices a movement --------------------------------------------------------

    private fun drawListeners(): Int {
        val listeners: Any = ReflectionHelpers.getField(stage.viewTreeObserver, "mOnPreDrawListeners") ?: return 0
        return ReflectionHelpers.callInstanceMethod(listeners, "size")
    }

    @Test
    fun aRootHasOneDrawListenerUntilItIsDestroyed() {
        show(top = 160, height = 400, pageDp = 200f)
        val withRoot = drawListeners()
        slot.takeOutAndPutBack(root)
        frames(3)
        assertEquals("a row that is laid out again", withRoot, drawListeners())
        root.destroy()
        assertEquals("destroyed", withRoot - 1, drawListeners())
    }

    /** Leaving the window destroys the root for good, so a recycled card has nothing left to watch. */
    @Test
    fun aRootThatLeftTheWindowLeavesNoDrawListenerAlsoWhenItComesBack() {
        show(top = 160, height = 400, pageDp = 200f)
        val withRoot = drawListeners()
        slot.removeView(root)
        assertEquals("destroyed on detach", 0L, root.nativeHandle)
        assertEquals("detached", withRoot - 1, drawListeners())
        slot.addView(root, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        frames(3)
        assertEquals("attached again", withRoot - 1, drawListeners())
    }

    // --- the frame callback ------------------------------------------------------------------------

    /**
     * Whether something waits for the next frame. A paused frame is only a time in the choreographer, 0
     * without one; the looper does not know it. A redraw waits too, so ask after the last frame that draws.
     */
    private fun waitsForAFrame(): Boolean =
        ShadowChoreographer.getNextVsyncTimeNanos() > Duration.ofMillis(SystemClock.uptimeMillis()).toNanos()

    private fun startMoving() {
        show(top = 800, height = 1400, pageDp = 652f)
        assertFalse("idle before it moves", waitsForAFrame())
        move(760 downTo 400 step 40, ::offset)
        // Also proves that the helper sees a waiting frame, so its "no" below means something.
        assertTrue("the root waits for its rest", waitsForAFrame())
    }

    @Test
    fun noFrameIsAskedForAtRest() {
        startMoving()
        atRest()
        assertFalse(waitsForAFrame())
    }

    @Test
    fun noFrameIsAskedForAfterTheRootIsDetachedWhileItMoves() {
        startMoving()
        slot.removeView(root)
        assertEquals("destroyed on detach", 0L, root.nativeHandle)
        assertEquals(nothing, atRest())
        assertFalse(waitsForAFrame())
    }

    @Test
    fun noFrameIsAskedForAfterTheRootIsDestroyedWhileItMoves() {
        startMoving()
        root.destroy()
        for (place in 360 downTo 0 step 40) {
            offset(place)
            frames(1)
        }
        assertEquals(nothing, atRest())
        assertFalse(waitsForAFrame())
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)

        /** Two frames at the same place are rest; the rest is applied in one more, and one shows a repeat. */
        const val REST_FRAMES = 5
    }
}
