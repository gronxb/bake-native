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
                visibleBottom = VisibleBottom { now.height - visibleInset(it) }
                layOutAgain = { isAsked = true }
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
            for (window in listOfNotNull(decor, extra())) tell(window)
            repeat(2) { frame() }
        }

        private fun extra() = BakeImeWindow.of(decor)?.view

        /** PhoneWindowManager: only a window with adjustNothing is not told of the keyboard. The extra window never has that mode. */
        private fun visibleInset(window: View): Int {
            val screen = told.getValue(window)
            val hears = window !== decor || case.mode != LayoutParams.SOFT_INPUT_ADJUST_NOTHING
            return if (hears) maxOf(screen.keyboard, screen.bar) else screen.bar
        }

        private fun tell(window: View) {
            told[window] = now
            val resizes = window === decor && case.mode == LayoutParams.SOFT_INPUT_ADJUST_RESIZE
            insets(window, system = if (resizes) maxOf(now.keyboard, now.bar) else now.bar, stable = now.bar)
            window.layout(0, 0, if (window === decor) now.width else 1, now.height)
            if (window === decor) root.layout(0, 0, now.width, now.height)
        }

        /** Something lays the windows out. A window that asked for it gets what the system has by then. */
        private fun frame() {
            if (isAsked) tell(decor)
            isAsked = false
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
