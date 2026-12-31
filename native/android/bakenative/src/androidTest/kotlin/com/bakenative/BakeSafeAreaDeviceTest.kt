package com.bakenative

import android.os.Build
import android.util.Log
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test

/** The bottom bar below Android 11 for a page behind it, with and without an action bar, with and without the keyboard. */
@Suppress("DEPRECATION")
class BakeSafeAreaDeviceTest {
    private class Case(val hasBar: Boolean, val mode: Int, val takesTheBar: Boolean) {
        override fun toString() = "action bar=$hasBar mode=$mode a parent takes the bar=$takesTheBar"
    }

    @Test
    fun theSafeAreaIsTheBarAndNotTheKeyboard() {
        assumeTrue("from Android 11 on each has its own insets", Build.VERSION.SDK_INT < 30)
        val cases = listOf(true, false).flatMap { bar -> ImeTestScreen.MODES.keys.flatMap { mode -> listOf(false, true).map { Case(bar, mode, it) } } }
        everyCase(cases) { case ->
            val screen = ImeTestScreen(case.mode, if (case.hasBar) ImeTestActivity::class.java else ImeTestPlainActivity::class.java)
            try {
                assertEquals("the action bar", case.hasBar, screen.activity.actionBar != null)
                val bar = screen.read { screen.decor.rootWindowInsets.stableInsetBottom }
                screen.used = if (case.takesTheBar) bar else 0
                screen.goBehindTheBar()
                val safe = if (case.takesTheBar) 0 else bar
                fun check(state: String) {
                    val (told, reached) = screen.read { screen.root.windowSafeBottomPx to screen.decor.rootWindowInsets.systemWindowInsetBottom }
                    Log.i(ImeTestScreen.TAG, "api=${Build.VERSION.SDK_INT} safe area, $case, $state: $told, window's system inset $reached, root to ${screen.read { screen.rootEnd() }}")
                    assertEquals("$state: safe area", safe, told)
                }
                check("closed")
                screen.openKeyboard(screen.field)
                check("open")
                screen.hasWindows("safe area, $case, open", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                val covered = screen.read { screen.rootEnd() } - safe - screen.keyboardTop()
                assertEquals("covered", "didShow" to covered, screen.read { screen.events.last() })
                if (case.mode == LayoutParams.SOFT_INPUT_ADJUST_RESIZE) {
                    assertEquals("the keyboard is in the system inset", true, screen.read { screen.decor.rootWindowInsets.systemWindowInsetBottom } > bar)
                }
                screen.back()
                screen.waitForKeyboard(false)
                check("closed again")
            } finally {
                screen.close()
            }
        }
    }
}
