package com.bakenative

import android.app.UiAutomation
import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.WindowManager.LayoutParams
import android.view.inputmethod.EditorInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import kotlin.math.abs

/**
 * Where the page's window and the extra window end, side by side, as the library reads them. The JVM tests have a window whose
 * two ends never agree, "which no known phone has". This looks for one: when the windows have settled, the extra window ends
 * where the part of the page's window above the bar ends. Only adjustNothing has an extra window.
 */
class BakeImeBothEndsDeviceTest {
    private enum class Page { PLAIN, BEHIND_THE_BAR, HIDDEN_BAR, LANDSCAPE }

    private data class Ends(val bottom: Int, val system: Int, val stable: Int, val visible: Int) {
        val aboveTheBar get() = bottom - system
    }

    @Suppress("DEPRECATION")
    private fun ends(of: View): Ends {
        val at = IntArray(2)
        of.getLocationOnScreen(at)
        val insets = of.rootWindowInsets
        return Ends(at[1] + of.height, insets.systemWindowInsetBottom, insets.stableInsetBottom, ImeBelow30State().visibleBottom.of(of))
    }

    @Test
    fun theExtraWindowEndsWhereThePageDoes() = withoutTheFullScreenMessage {
        assumeTrue("Android 9 and 10", Build.VERSION.SDK_INT < 30)
        everyCase(Page.entries.flatMap { page -> ImeTestScreen.MODES.keys.map { page to it } }) { (page, mode) ->
            // Without an action bar the field is far above the keyboard in landscape too, so adjustPan has nothing to move.
            val screen = ImeTestScreen(mode, ImeTestPlainActivity::class.java)
            val wrong = ArrayList<String>()
            try {
                // Else the keyboard would fill the screen in landscape with a field of its own.
                screen.main { screen.field.imeOptions = screen.field.imeOptions or EditorInfo.IME_FLAG_NO_FULLSCREEN }
                when (page) {
                    Page.PLAIN -> Unit
                    Page.BEHIND_THE_BAR -> screen.goBehindTheBar()
                    Page.HIDDEN_BAR -> screen.goBehindTheBar(ignores = true, hidden = true)
                    Page.LANDSCAPE -> {
                        assertTrue(screen.instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_90))
                        screen.waitFor("landscape") { screen.decor.width > screen.decor.height }
                    }
                }
                screen.main { assertTrue("the field takes the focus", screen.field.requestFocus()) }
                SystemClock.sleep(1000)
                fun look(state: String, keyboardTop: Int?) {
                    val own = screen.read { ends(screen.decor) }
                    val extra = screen.read { BakeImeWindow.of(screen.decor)?.view?.let(::ends) }
                    val (rootEnd, safe) = screen.read { screen.rootEnd() to screen.root.windowSafeBottomPx }
                    val pageEnd = if (page == Page.HIDDEN_BAR) rootEnd else minOf(rootEnd, own.bottom - own.stable)
                    screen.hasWindows("ends, $page, ${ImeTestScreen.MODES[mode]}, $state", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                    // The event is in px. The page can also ask, and gets dp: it may be less than 1 dp off.
                    val (isOpen, told) = screen.read { screen.isOpen() to (screen.events.lastOrNull()?.second ?: 0) }
                    val askedDp = screen.read { (screen.root.handleKeyboardModuleCallTyped("getHeight") as Number).toDouble() }
                    Log.i(
                        ImeTestScreen.TAG,
                        "api=${Build.VERSION.SDK_INT} ends, $page, ${ImeTestScreen.MODES[mode]}, system has ${screen.systemMode()}, $state: page $own, extra $extra, " +
                            "root to $rootEnd, page to $pageEnd, safe=$safe, keyboard from $keyboardTop, open=$isOpen, told=$told px and $askedDp dp",
                    )
                    val hasExtra = mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                    if ((extra != null) != hasExtra) wrong += "$state: an extra window=${extra != null}"
                    if (extra != null && extra.bottom != own.aboveTheBar) wrong += "$state: the page ends at ${own.aboveTheBar}, the extra window at ${extra.bottom}"
                    val right = if (keyboardTop == null) 0 else maxOf(0, pageEnd - keyboardTop)
                    if (told != right || isOpen != (keyboardTop != null)) wrong += "$state: told $told and open=$isOpen, right is $right"
                    val rightDp = right / screen.activity.resources.displayMetrics.density
                    if (abs(askedDp - rightDp) >= 1) wrong += "$state: asked $askedDp dp, right is $rightDp dp"
                }
                look("closed", null)
                screen.openKeyboard(screen.field)
                screen.waitUntilQuiet()
                look("open", screen.keyboardTop())
                screen.back()
                screen.waitForKeyboard(false)
                look("closed again", null)
                assertEquals("", wrong.joinToString("; "))
            } finally {
                screen.close()
                if (page == Page.LANDSCAPE) {
                    screen.instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_FREEZE_0)
                    SystemClock.sleep(1000)
                    screen.instrumentation.uiAutomation.setRotation(UiAutomation.ROTATION_UNFREEZE)
                }
            }
        }
    }
}
