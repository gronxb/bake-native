package com.bakenative

import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.graphics.Insets
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.WindowInsets
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter
import java.time.Duration

/**
 * The keyboard over a window of 400 x 800 px that passes nothing about it on to the page, as each window that is not
 * edge-to-edge does, and the way Android moves such a window up for the focused field (adjustPan).
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34], qualifiers = WINDOW_400_BY_800, shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"],
)
class KeyboardOverAWindowTest {
    /** Puts the page where the host wants it: the whole window, or a card in it. */
    private class Host(context: Context) : FrameLayout(context) {
        var pageTop = 0
        var pageEnd = 800

        override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
            getChildAt(0)?.layout(0, pageTop, 400, pageEnd)
        }
    }

    private val activity: Activity = visibleActivity().get()
    private val decor = activity.window.decorView as ViewGroup
    private val host = Host(activity)
    private val events = mutableListOf<Pair<String, Int>>()
    private val roots = mutableListOf<BakeNativeRootView>()
    private var keyboard = 0

    @Before
    fun framesComeWithTheClock() {
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(FRAME)
        animations(1f)
        NativeCalls.reset()
        decor.addView(host)
    }

    @After
    fun close() {
        roots.forEach { it.destroy() }
        animations(1f)
    }

    private fun animations(scale: Float) = ReflectionHelpers.callStaticMethod<Any?>(
        ValueAnimator::class.java, "setDurationScale", ClassParameter.from(Float::class.javaPrimitiveType, scale),
    )

    private fun page(top: Int = 0, end: Int = 800): BakeNativeRootView {
        BakeNativeRootView.skipNativeInitForTest = true
        val root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        roots += root
        root.nativeHandle = 1L
        root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
        if (Build.VERSION.SDK_INT < 30) {
            root.imeState.below30.visibleBottom = VisibleBottom { 800 - keyboard }
            root.imeState.below30.layOutAgain = {
                root.reportImeBelow30(it)
                true
            }
        }
        host.pageTop = top
        host.pageEnd = end
        host.addView(root)
        val field = EditText(activity)
        root.pageScrollView.addView(field)
        frames(3)
        decor.layout(0, 0, 400, 800)
        host.layout(0, 0, 400, 800)
        root.layout(0, top, 400, end)
        field.layout(0, 0, 200, 40)
        assertTrue(field.requestFocus())
        frames(3)
        assertEquals("before the keyboard", emptyList<Any>(), events)
        return root
    }

    private fun frames(count: Int) = repeat(count) { shadowOf(Looper.getMainLooper()).idleFor(FRAME) }

    /** The system lays the window out when the keyboard comes or goes. The page itself gets no insets. */
    private fun keyboard(height: Int, frames: Int = 30) {
        keyboard = height
        layOutTheWindow()
        frames(frames)
    }

    private fun layOutTheWindow() {
        if (Build.VERSION.SDK_INT >= 30) setViewRootWindowInsets(decor, insets(keyboard))
        decor.viewTreeObserver.dispatchOnGlobalLayout()
    }

    private fun insets(keyboard: Int) = WindowInsets.Builder()
        .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, keyboard)).setVisible(WindowInsets.Type.ime(), keyboard > 0).build()

    /** Android draws each step of its pan, and lays nothing out for it. */
    private fun pan(px: Int) {
        val viewRoot = ReflectionHelpers.getField<Any>(ReflectionHelpers.getField<Any>(decor, "mAttachInfo"), "mViewRootImpl")
        ReflectionHelpers.setField(viewRoot, "mCurScrollY", px)
        assertEquals(-px, IntArray(2).also(decor::getLocationInWindow)[1])
        decor.viewTreeObserver.dispatchOnPreDraw()
    }

    private fun BakeNativeRootView.isOpen() = handleKeyboardModuleCallTyped("isVisible")
    private fun BakeNativeRootView.height() = (handleKeyboardModuleCallTyped("getHeight") as Number).toInt()

    // --- a window that passes nothing on ----------------------------------------------------------

    /** The field is at the top, so Android does not move the window, and the app lays nothing out. */
    @Test
    fun aFullPageIsToldTheKeyboardAndItsEnd() {
        val root = page()
        keyboard(300)
        assertEquals("didShow" to 300, events.lastOrNull())
        assertEquals("one start and one end: $events", listOf("willShow", "didShow"), events.map { it.first }.filter { it != "move" })
        assertEquals(listOf(true, 300), listOf(root.isOpen(), root.height()))
        events.clear()
        keyboard(0)
        assertEquals("didHide" to 0, events.lastOrNull())
        assertEquals("one start and one end: $events", listOf("willHide", "didHide"), events.map { it.first }.filter { it != "move" })
        assertEquals(listOf(false, 0), listOf(root.isOpen(), root.height()))
    }

    @Test
    fun aCardIsToldThePartThatCoversIt() {
        val root = page(top = 200, end = 700)
        keyboard(300)
        assertEquals("didShow" to 200, events.lastOrNull())
        assertEquals(listOf(true, 200), listOf(root.isOpen(), root.height()))
    }

    /** Open, but it covers nothing: with a height the bar would move up a second time. */
    @Test
    fun aPageThatTheWindowMadeShorterHearsThatItIsOpenAndOfNoHeight() {
        val root = page()
        host.pageEnd = 500
        root.layout(0, 0, 400, 500)
        keyboard(300)
        assertEquals("didShow" to 0, events.lastOrNull())
        assertEquals("nothing moves: $events", setOf(0), events.map { it.second }.toSet())
        assertEquals(listOf(true, 0), listOf(root.isOpen(), root.height()))
    }

    @Test
    @Config(sdk = [34])
    fun aHostThatUsesUpTheInsetsHidesNothing() {
        page()
        host.setOnApplyWindowInsetsListener { _, _ -> WindowInsets.CONSUMED }
        decor.dispatchApplyWindowInsets(insets(300))
        assertEquals("the page got no insets", emptyList<Any>(), events)
        keyboard(300)
        assertEquals("didShow" to 300, events.lastOrNull())
    }

    /** Where the insets do reach the page, they report, and the layout that follows says nothing more. */
    @Test
    @Config(sdk = [34])
    fun insetsThatReachThePageAreToldOnce() {
        val root = page()
        setViewRootWindowInsets(decor, insets(300))
        root.dispatchApplyWindowInsets(insets(300))
        frames(1)
        keyboard(300)
        assertEquals(listOf("didShow" to 300), events)
    }

    @Test
    fun withoutAnimationsOnlyTheEndIsTold() {
        animations(0f)
        page()
        keyboard(300)
        keyboard(0)
        assertEquals(listOf("didShow" to 300, "didHide" to 0), events)
    }

    @Test
    fun layoutsWithoutAChangeSayNothing() {
        page()
        keyboard(300)
        assertEquals("didShow" to 300, events.lastOrNull())
        events.clear()
        repeat(5) { layOutTheWindow() }
        frames(5)
        assertEquals(emptyList<Any>(), events)
    }

    @Test
    fun aPageThatIsClosedListensNoMore() {
        val before = listeners()
        repeat(3) {
            val root = page()
            keyboard(300)
            assertEquals("page $it", "didShow" to 300, events.lastOrNull())
            host.removeView(root)
            root.destroy()
            events.clear()
            assertEquals("listeners after page $it", before, listeners())
            keyboard(0)
            assertEquals("a closed page hears nothing", emptyList<Any>(), events)
        }
    }

    private fun listeners(): Int {
        val all = ReflectionHelpers.getField<Any?>(decor.viewTreeObserver, "mOnGlobalLayoutListeners") ?: return 0
        return ReflectionHelpers.callInstanceMethod(all, "size")
    }

    /**
     * Android moves a floating sheet above the keyboard, and the inset of its window is 0 again while the keyboard is open. The
     * page still has an open keyboard, until the sheet is given insets without one.
     */
    @Test
    @Config(sdk = [34])
    fun aFloatingSheetHasItsKeyboardUntilItReallyCloses() {
        val root = page()
        val panel = BakeModalView(activity)
        panel.applyFrame(0, 0, 400, 300)
        root.presentOrUpdateSheetDialog(panel)
        frames(3)
        assertTrue(root.isFloatingSheetOnTop())
        val sheet = checkNotNull(root.sheetState.container)
        val window = sheet.rootView
        events.clear()
        fun told() = root.isOpen() to events.map { it.first }.filter { it != "move" }
        fun windowHas(height: Int) {
            setViewRootWindowInsets(window, insets(height))
            window.viewTreeObserver.dispatchOnGlobalLayout()
            frames(30)
        }
        fun sheetIsGiven(height: Int) {
            sheet.dispatchApplyWindowInsets(insets(height))
            window.viewTreeObserver.dispatchOnPreDraw()
            frames(30)
        }
        sheetIsGiven(300)
        windowHas(300)
        assertEquals("it opens", true to listOf("didShow"), told())
        windowHas(0)
        assertEquals("the sheet has moved up", true to listOf("didShow"), told())
        sheetIsGiven(0)
        assertEquals("it closes", false to listOf("didShow", "didHide"), told())
    }

    // --- a window that Android has moved up --------------------------------------------------------

    @Test
    fun thePanIsTakenFromWhatThePageIsTold() {
        val root = page()
        keyboard(300)
        assertEquals("didShow" to 300, events.lastOrNull())
        for (step in listOf(40, 90, 120, 120)) pan(step)
        assertEquals(180, root.height())
        assertEquals("the bar stands on the keyboard", 180, events.last().second)
        assertEquals(true, root.isOpen())
    }

    /** The page has the same height with a layout before the pan as with one after it. */
    @Test
    fun aLayoutAfterThePanChangesNothing() {
        val root = page()
        keyboard(300)
        for (step in listOf(60, 120, 120)) pan(step)
        val before = listOf(root.height(), events.lastOrNull()?.second, NativeCalls.keyboard.lastOrNull())
        assertEquals(listOf(180, 180, 300.0), before)
        layOutTheWindow()
        frames(5)
        pan(120)
        assertEquals(before, listOf(root.height(), events.lastOrNull()?.second, NativeCalls.keyboard.lastOrNull()))
    }

    /** The field at the very end: the window has moved as far as the keyboard is high. */
    @Test
    fun anOpenKeyboardIsNotReadAsClosedBecauseOfThePan() {
        val root = page()
        keyboard(300)
        for (step in listOf(150, 300, 300)) pan(step)
        layOutTheWindow()
        frames(30)
        pan(300)
        assertEquals(listOf(true, 0), listOf(root.isOpen(), root.height()))
        assertEquals("no closing: $events", emptyList<Any>(), events.filter { it.first.endsWith("Hide") })
    }

    /** The end of the card is 100 px above the end of the window, and the pan is taken off once. */
    @Test
    fun theCardAlsoCountsThePanOnce() {
        val root = page(top = 200, end = 700)
        keyboard(300)
        for (step in listOf(50, 50)) pan(step)
        assertEquals(150, root.height())
        assertEquals(150, events.lastOrNull()?.second)
        for (step in listOf(250, 250)) pan(step)
        assertEquals("not below 0", 0, root.height())
    }

    /** Android works its pan out in a layout, not after a scroll: else both would lift the field. */
    @Test
    @Config(sdk = [28])
    fun aFieldThatWasScrolledUnderAPanAsksForOneLayout() {
        val root = page()
        keyboard(300)
        for (step in listOf(120, 120)) pan(step)
        frames(5)
        var layouts = 0
        val count = ViewTreeObserver.OnGlobalLayoutListener { layouts++ }
        decor.viewTreeObserver.addOnGlobalLayoutListener(count)
        val field: View = root.rootView.findFocus()
        repeat(4) {
            field.offsetTopAndBottom(-10)
            pan(120)
            frames(1)
            assertEquals("while it still scrolls", 0, layouts)
        }
        repeat(4) {
            pan(120)
            frames(2)
        }
        decor.viewTreeObserver.removeOnGlobalLayoutListener(count)
        assertEquals(1, layouts)
    }

    private companion object {
        val FRAME: Duration = Duration.ofMillis(16)
    }
}
