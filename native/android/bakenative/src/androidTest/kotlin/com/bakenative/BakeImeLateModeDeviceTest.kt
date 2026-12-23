package com.bakenative

import android.os.Build
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * An activity that sets its keyboard mode after its window has come. Android 9 forgets that mode when a view appears or goes,
 * and takes adjustPan. It does so without a view of ours too. When this library sends the window its own attributes again,
 * the system has the host's mode again.
 */
class BakeImeLateModeDeviceTest {
    private val modes = ImeTestScreen.MODES.filterKeys { it != LayoutParams.SOFT_INPUT_ADJUST_PAN }

    private fun ImeTestScreen.forget() {
        main { hostField.visibility = if (hostField.visibility == View.VISIBLE) View.INVISIBLE else View.VISIBLE }
        waitFor("a layout") { !root.isLayoutRequested }
        SystemClock.sleep(300)
    }

    @Test
    fun theHostsOwnAttributesAreWhatTheSystemHasAfterwards() {
        assumeTrue("Android 9", Build.VERSION.SDK_INT == 28)
        everyCase(modes.toList()) { (mode, name) ->
            val screen = ImeTestScreen(mode, late = true)
            try {
                val before = screen.systemAttributes()
                assertEquals("as the host set it", name, screen.systemMode())
                screen.forget()
                assertEquals("Android has forgotten it", "pan", screen.systemMode())
                val own = screen.read { LayoutParams().apply { copyFrom(screen.activity.window.attributes) } }
                screen.main { assertTrue(screen.root.imeState.below30.layOutAgain(screen.decor)) }
                SystemClock.sleep(500)
                assertEquals("all of the host's attributes", before, screen.systemAttributes())
                assertEquals("its own did not change", 0, screen.read { own.copyFrom(screen.activity.window.attributes) })
            } finally {
                screen.close()
            }
        }
    }

    /** The window had a mode from the start, so this change stays. Behind the bar the keyboard covers the same part in each mode. */
    @Test
    fun aModeThatChangesWithAnOpenKeyboardKeepsTheHeight() {
        assumeTrue("Android 9 and 10", Build.VERSION.SDK_INT < 30)
        val all = ImeTestScreen.MODES.keys
        everyCase(all.flatMap { from -> (all - from).map { from to it } }) { (from, to) ->
            val screen = ImeTestScreen(from)
            try {
                screen.goBehindTheBar()
                screen.openKeyboard(screen.field)
                val covered = screen.read { screen.rootEnd() - screen.decor.rootWindowInsets.stableInsetBottom } - screen.keyboardTop()
                assertEquals("before", "didShow" to covered, screen.read { screen.events.last() })
                var layouts = 0
                screen.main { screen.decor.viewTreeObserver.addOnGlobalLayoutListener { layouts++ } }
                screen.changeMode(to)
                assertTrue("the keyboard is still there", screen.keyboardIsShown())
                Log.i(ImeTestScreen.TAG, "api=${Build.VERSION.SDK_INT} mode $from to $to: layouts after it=$layouts covered=$covered events=${screen.read { screen.events.toList() }}")
                assertEquals("after", "didShow" to covered, screen.read { screen.events.last() })
                screen.hasWindows("mode $from to $to", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                assertTrue("open", screen.read { screen.isOpen() })
                screen.back()
                screen.waitForKeyboard(false)
                assertEquals("closed", "didHide" to 0, screen.read { screen.events.last() })
            } finally {
                screen.close()
            }
        }
    }

    /** Views come and go and the page moves while the keyboard is open: no event that is not true, and no going back and forth. */
    @Test
    fun viewsThatComeAndGoWithAnOpenKeyboardSayNothing() {
        assumeTrue("Android 9", Build.VERSION.SDK_INT == 28)
        everyCase(modes.toList()) { (mode, name) ->
            val screen = ImeTestScreen(mode, late = true)
            try {
                // Behind the bar the page keeps its size in each mode, so nothing about the keyboard changes for it.
                screen.goBehindTheBar()
                screen.openKeyboard(screen.field)
                val told = screen.read { screen.events.last() }
                var asked = 0
                val ask = screen.root.imeState.below30.layOutAgain
                screen.main {
                    screen.events.clear()
                    screen.root.imeState.below30.layOutAgain = { window ->
                        if (window === screen.decor) asked++
                        ask(window)
                    }
                }
                val seen = ArrayList<String>()
                repeat(20) {
                    screen.forget()
                    seen += "${screen.systemMode()} asked=$asked"
                    assertTrue("$name, change $it: asked $asked", asked <= it + 1)
                }
                val changes = asked
                repeat(30) {
                    screen.main { screen.field.translationY = it.toFloat(); screen.root.pageScrollView.scrollBy(0, 1); screen.root.requestLayout() }
                    SystemClock.sleep(20)
                }
                Log.i(ImeTestScreen.TAG, "api=28 late mode=$name told=$told: $seen, moving asked=${asked - changes}, events=${screen.read { screen.events.toList() }}")
                assertEquals("$name: while the page moves", changes, asked)
                assertEquals("$name: nothing false is told", emptyList<Any>(), screen.read { screen.events.toList() })
                assertTrue("$name: the keyboard is still there", screen.keyboardIsShown() && screen.read { screen.isOpen() })
            } finally {
                screen.close()
            }
        }
    }
}
