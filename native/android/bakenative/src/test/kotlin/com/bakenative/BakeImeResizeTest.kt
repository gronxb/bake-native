package com.bakenative

import android.app.Activity
import android.graphics.Insets
import android.graphics.Rect
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager.LayoutParams
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

/**
 * The screen turns or is split on Android 9 and 10. The system has the new size first, and each window learns of it a
 * little later. In between `getWindowVisibleDisplayFrame` gives the new frame less the old insets, while the window has its old size.
 * The numbers are those of an Android 9 emulator: 1080 x 2400 px, a bar of 126 px, which is at the side when the screen has turned.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeResizeTest {
    /** What the system knows of the screen or of one half of it. [keyboard] is measured from the bottom edge, with the bar. */
    private data class Screen(val name: String, val width: Int, val height: Int, val bar: Int, val keyboard: Int)

    private class Case(val name: String, val mode: Int, val states: List<Screen>, val extraFirst: Boolean)

    /** One window after the other, each with the size and insets that it was told last. */
    private inner class Phone(private val case: Case) {
        private val controller = visibleActivity()
        private val activity: Activity = controller.get()
        private val decor = activity.window.decorView as ViewGroup
        private val told = HashMap<View, Screen>()
        private var now = case.states.first()
        private var isAsked = false
        var refuses = false
        var asked = 0
        var reads = 0

        /** Runs before the system answers for the window with the page. */
        var beforeDecorAnswers: (() -> Unit)? = null
        val events = mutableListOf<Pair<String, Int>>()
        val root: BakeNativeRootView

        init {
            activity.window.setSoftInputMode(case.mode)
            root = try {
                BakeNativeRootView.skipNativeInitForTest = true
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            root.imeState.keyboardEventForTest = { state, overlap -> events += state to overlap }
            root.imeState.below30.run {
                animationsAreOn = { false }
                visibleBottom = VisibleBottom {
                    reads++
                    if (it === decor) beforeDecorAnswers?.invoke()
                    frameEnd(it, now) - visibleInset(it)
                }
                layOutAgain = {
                    asked++
                    isAsked = !refuses
                    isAsked
                }
            }
            // Until the windows are attached and laid out by Robolectric, nothing covers them.
            val real = root.imeState.below30.visibleBottom
            root.imeState.below30.visibleBottom = VisibleBottom { decor.height }
            decor.addView(root)
            val field = EditText(activity)
            root.pageScrollView.addView(field)
            root.layout(0, 0, 400, 800)
            field.layout(0, 0, 200, 40)
            assertTrue(field.requestFocus())
            assertEquals(case.name, case.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING, extra() != null)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(case.name, emptyList<Any>(), events)
            root.imeState.below30.visibleBottom = real
            tellAll()
            repeat(2) { frame() }
        }

        private fun extra() = BakeImeWindow.of(decor)?.view

        /**
         * PhoneWindowManager.layoutWindowLw of Android 9: a window with FLAG_LAYOUT_IN_SCREEN and without
         * FLAG_LAYOUT_INSET_DECOR gets the restricted screen, which ends above the bar. So the bar is no inset of the extra one.
         */
        private fun frameEnd(window: View, screen: Screen) = if (window === decor) screen.height else screen.height - screen.bar

        /** Only a window with adjustNothing is not told of the keyboard. The extra window never has that mode. */
        private fun visibleInset(window: View): Int {
            val screen = told.getValue(window)
            if (window !== decor) return maxOf(screen.keyboard - screen.bar, 0)
            return if (case.mode != LayoutParams.SOFT_INPUT_ADJUST_NOTHING) maxOf(screen.keyboard, screen.bar) else screen.bar
        }

        private fun tell(window: View) {
            told[window] = now
            val resizes = window !== decor || case.mode == LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            val stable = if (window === decor) now.bar else 0
            insets(window, system = if (resizes) maxOf(visibleInset(window), stable) else stable, stable = stable)
            window.layout(0, 0, if (window === decor) now.width else 1, frameEnd(window, now))
            if (window === decor) root.layout(0, 0, now.width, now.height)
        }

        /** Something lays the windows out. A window that asked for it gets what the system has by then. */
        fun frame(next: Screen = now) {
            if (isAsked) tell(decor)
            isAsked = false
            now = next
            for (window in listOfNotNull(decor, extra())) window.viewTreeObserver.dispatchOnGlobalLayout()
        }

        fun becomes(screen: Screen) {
            now = screen
            repeat(3) { frame() }
            val windows = listOfNotNull(decor, extra())
            for (window in if (case.extraFirst) windows.reversed() else windows) {
                tell(window)
                repeat(2) { frame() }
            }
        }

        fun tellAll() = listOfNotNull(decor, extra()).forEach(::tell)

        fun systemHas(screen: Screen) {
            now = screen
        }

        fun close() {
            root.destroy()
            controller.pause().stop().destroy()
        }
    }

    private fun insets(window: View, system: Int, stable: Int) {
        val none = ClassParameter.from(Boolean::class.javaPrimitiveType, false)
        @Suppress("DEPRECATION")
        val insets = if (Build.VERSION.SDK_INT >= 29) {
            WindowInsets.Builder().setSystemWindowInsets(Insets.of(0, 0, 0, system)).setStableInsets(Insets.of(0, 0, 0, stable)).build()
        } else {
            // Android 9 has no builder.
            ReflectionHelpers.callConstructor(
                WindowInsets::class.java, ClassParameter.from(Rect::class.java, Rect(0, 0, 0, system)),
                ClassParameter.from(Rect::class.java, null), ClassParameter.from(Rect::class.java, Rect(0, 0, 0, stable)), none, none,
                ClassParameter.from(android.view.DisplayCutout::class.java, null),
            )
        }
        val attachInfo = ReflectionHelpers.getField<Any>(window, "mAttachInfo")
        ReflectionHelpers.setField(ReflectionHelpers.getField<Any>(attachInfo, "mViewRootImpl"), "mLastWindowInsets", insets)
    }

    /** The bar between two halves is dragged, and the window is one size behind in every frame, at one speed. */
    @Test
    fun aDraggedSplitEndsWithTheLastSizeAndAsksOnceForAFrame() {
        for (up in listOf(false, true)) for (keyboard in listOf(0, 300)) for (case in cases(keyboard = false).filter { "half" in it.name }) {
            val name = "${case.name}, keyboard $keyboard, up=$up"
            val sizes = (0..30).map { Screen("size $it", 1080, 1137 + (if (up) -20 else 20) * it, 0, keyboard) }
            val phone = Phone(Case(name, case.mode, sizes.take(1), case.extraFirst))
            val before = phone.events.toList()
            assertEquals(name, if (keyboard > 0) listOf("didShow" to keyboard) else emptyList(), before)
            phone.asked = 0
            phone.reads = 0
            sizes.drop(1).forEach(phone::frame)
            val windows = if (case.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING) 2 else 1
            println("$name: 30 sizes, asked ${phone.asked}, read ${phone.reads}")
            assertTrue("$name: asked ${phone.asked}", phone.asked <= if (windows == 2) 0 else 30)
            // One read for each layout of a window. With two windows a reading that looks like a change is checked with two more.
            assertTrue("$name: read ${phone.reads}", phone.reads <= if (windows == 2) 30 * 2 * 3 else 30)
            assertEquals("$name: nothing while it is dragged", before, phone.events)
            // It stands still, and the keyboard has another height there. Two layouts later the page knows it.
            val last = sizes.last().copy(keyboard = if (keyboard > 0) 340 else 0)
            phone.systemHas(last)
            // The system tells each window its last size. With adjustPan the question alone has to be enough.
            if (case.mode != LayoutParams.SOFT_INPUT_ADJUST_PAN) phone.tellAll()
            repeat(2) { phone.frame() }
            val after = if (keyboard > 0) before + ("didShow" to 340) else before
            assertEquals("$name: two layouts after it", after, phone.events)
            phone.asked = 0
            repeat(5) { phone.frame() }
            assertEquals("$name: no more questions", 0, phone.asked)
            assertEquals(name, after, phone.events)
            phone.close()
        }
    }

    /** The two windows are asked one after the other. */
    @Test
    fun aFrameThatChangesBetweenTheTwoAnswersIsNoKeyboard() {
        for (case in cases(keyboard = false).filter { it.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING }) {
            val phone = Phone(case)
            var turns = 0
            phone.systemHas(case.states[1])
            phone.beforeDecorAnswers = {
                turns++
                phone.systemHas(case.states[0])
            }
            phone.frame()
            assertEquals("the page's window was asked", 1, turns)
            phone.beforeDecorAnswers = null
            phone.becomes(case.states[0])
            assertEquals(case.name, emptyList<Any>(), phone.events)
            phone.close()
        }
    }

    /** The window belongs to the host app. Asking for another layout gives it the attributes it has. */
    @Test
    fun theHostsWindowKeepsItsAttributes() {
        val controller = visibleActivity()
        val window = controller.get().window
        window.addFlags(LayoutParams.FLAG_KEEP_SCREEN_ON or LayoutParams.FLAG_SECURE)
        window.setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_PAN or LayoutParams.SOFT_INPUT_STATE_VISIBLE)
        window.attributes = window.attributes.apply { screenBrightness = 0.5f; title = "Host" }
        val state = ImeBelow30State()
        repeat(2) {
            shadowOf(Looper.getMainLooper()).idle()
            val before = LayoutParams().apply { copyFrom(window.attributes) }
            assertFalse(window.decorView.isLayoutRequested)
            state.layOutAgain(window.decorView)
            assertTrue("a layout comes", window.decorView.isLayoutRequested)
            shadowOf(Looper.getMainLooper()).idle()
            for (after in listOf(window.attributes, window.decorView.layoutParams as LayoutParams)) {
                assertEquals("no attribute differs", 0, LayoutParams().apply { copyFrom(before) }.copyFrom(after))
                assertEquals(before.toString(), after.toString())
            }
        }
        controller.pause().stop().destroy()
    }

    /** Android throws for a view that is no window any more. */
    @Test
    fun aWindowThatHasGoneIsNoCrash() {
        val controller = visibleActivity()
        val decor = controller.get().window.decorView
        val state = ImeBelow30State()
        assertTrue(state.layOutAgain(decor))
        controller.pause().stop().destroy()
        assertFalse(state.layOutAgain(decor))
    }

    @Test
    fun aQuestionThatNobodyHeardIsNotAnsweredByTheNextLayout() {
        for (case in cases(keyboard = false).filter { it.mode != LayoutParams.SOFT_INPUT_ADJUST_NOTHING }) {
            val phone = Phone(case)
            phone.refuses = true
            phone.systemHas(case.states[1])
            repeat(3) { phone.frame() }
            assertEquals("${case.name}: each layout asks", 3, phone.asked)
            assertEquals(case.name, emptyList<Any>(), phone.events)
            phone.refuses = false
            phone.becomes(case.states[1])
            assertEquals(case.name, emptyList<Any>(), phone.events)
            phone.close()
        }
    }

    /** Nothing turns and nothing is split. The page here goes behind the bar, so an open keyboard of the bar's height would show. */
    @Test
    fun aPlainOpeningAndClosingIsToldInEachMode() {
        val closed = Screen("closed", 1080, 2400, 126, 0)
        val open = closed.copy(name = "open", keyboard = 867)
        val wrong = cases(keyboard = false).filter { "half" in it.name }.mapNotNull { case ->
            val phone = Phone(Case(case.name, case.mode, listOf(closed), case.extraFirst))
            repeat(2) {
                phone.becomes(open)
                phone.becomes(closed)
            }
            val isOpen = phone.root.imeBottomInsetPx
            phone.close()
            val right = listOf("didShow" to 867, "didHide" to 0, "didShow" to 867, "didHide" to 0)
            "${case.name.substringBefore(",")}, ${case.extraFirst}: ${phone.events}, inset $isOpen".takeIf { phone.events != right || isOpen != 0 }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    private fun cases(keyboard: Boolean): List<Case> {
        fun height(px: Int) = if (keyboard) px else 0
        val whole = Screen("whole", 1080, 2400, 126, height(867))
        val turned = Screen("turned", 2400, 1080, 0, height(600))
        val half = Screen("half", 1080, 1137, 0, height(300))
        val modes = mapOf(
            "adjustNothing" to LayoutParams.SOFT_INPUT_ADJUST_NOTHING, "adjustPan" to LayoutParams.SOFT_INPUT_ADJUST_PAN,
            "adjustResize" to LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
        )
        return modes.flatMap { (name, mode) ->
            listOf(turned, half).flatMap { other ->
                listOf(false, true).filter { !it || name == "adjustNothing" }.map { extraFirst ->
                    Case("$name, ${other.name}, extraFirst=$extraFirst", mode, listOf(whole, other, whole, other), extraFirst)
                }
            }
        }
    }

    @Test
    fun aTurnOrASplitWithoutAKeyboardSaysNothing() {
        val wrong = cases(keyboard = false).mapNotNull { case ->
            val phone = Phone(case)
            case.states.drop(1).forEach(phone::becomes)
            phone.close()
            phone.events.takeIf { it.isNotEmpty() }?.let { "${case.name}: $it" }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** It is never closed on the way, and each change is told once with its own height. The page here knows of no bar and goes behind it. */
    @Test
    fun aKeyboardThatStaysOpenIsNeverClosedOnTheWay() {
        val wrong = cases(keyboard = true).mapNotNull { case ->
            val phone = Phone(case)
            case.states.drop(1).forEach(phone::becomes)
            phone.close()
            "${case.name}: ${phone.events}".takeIf { phone.events != case.states.map { "didShow" to it.keyboard } }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
