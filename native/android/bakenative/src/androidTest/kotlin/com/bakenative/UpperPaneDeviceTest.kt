package com.bakenative

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.graphics.Rect
import android.util.Log
import android.view.View
import android.view.WindowManager.LayoutParams
import android.widget.FrameLayout
import java.io.Closeable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** One IME, two real roots. Its top must be below the entire upper window, not just above a field. */
class UpperPaneDeviceTest {
    private val w = AfterRunWindows()

    @Test
    fun aKeyboardInTheLowerTaskDoesNotOpenInTheUpperTask() {
        assumeTrue("Android 9 split-screen action", android.os.Build.VERSION.SDK_INT == 28)
        check(w.shell("getprop ro.kernel.qemu") == "1") { "SETUP: leased emulator required" }
        w.withKeyboard {
            val upper = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            Closeable { upper.close() }.use {
                upper.lookBeforeEachFrame()
                w.main {
                    upper.hostField.visibility = View.GONE
                    upper.parent.setPadding(32, 24, 32, 24)
                }
                val before = w.main { upper.decor.afterRunFrame() }
                assertTrue("SETUP: portrait $before", before.height() > before.width() && w.main { !upper.activity.isInMultiWindowMode })
                Closeable { restore(upper, before) }.use {
                    assertTrue("SETUP: enter split", toggle())
                    w.await("SETUP: upper task docked") {
                        w.main {
                            val frame = upper.decor.afterRunFrame()
                            (upper.activity.isInMultiWindowMode && frame.top == 0 && frame.bottom in 1 until before.bottom) to
                                "full=$before upper=$frame"
                        }
                    }
                    w.task(ImeTestPlainActivity::class.java) { lower -> exercise(upper, lower) }
                }
            }
        }
    }

    private fun toggle() = w.instrumentation.uiAutomation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_TOGGLE_SPLIT_SCREEN)

    private fun restore(upper: ImeTestScreen, before: Rect) {
        if (w.main { upper.activity.isInMultiWindowMode }) assertTrue("RESTORE: exit split", toggle())
        w.await("RESTORE: full window") {
            w.main {
                val current = upper.decor.afterRunFrame()
                (!upper.activity.isInMultiWindowMode && upper.decor.hasWindowFocus() && current == before) to
                    "upper=$current expected=$before focus=${upper.decor.hasWindowFocus()}"
            }
        }
    }

    private fun exercise(upper: ImeTestScreen, lower: Activity) {
        val events = mutableListOf<Pair<String, Int>>()
        val root = w.main {
            val parent = FrameLayout(lower).apply { setPadding(32, 24, 32, 24) }
            lower.setContentView(parent)
            BakeNativeRootView(lower).also {
                it.imeState.keyboardEventForTest = { phase, height -> events += phase to height }
                parent.addView(it, FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            }
        }
        Closeable { w.main { root.destroy() } }.use {
            val field = w.main {
                BakeTextInput(lower).also {
                    root.pageScrollView.addView(it)
                    it.applyFrame(0, 0, 400, 120)
                }
            }
            w.await("SETUP: two offset cards") {
                w.main {
                    val a = upper.decor.afterRunFrame()
                    val b = lower.window.decorView.afterRunFrame()
                    val first = upper.root.afterRunFrame()
                    val second = root.afterRunFrame()
                    fun inset(card: Rect, window: Rect) = !card.isEmpty && card.top > window.top &&
                        card.bottom < window.bottom && card.left > window.left && card.right < window.right
                    (upper.activity.isInMultiWindowMode && lower.isInMultiWindowMode && lower.hasWindowFocus() &&
                        a.bottom <= b.top && inset(first, a) && inset(second, b) && second.contains(field.afterRunFrame())) to
                        "upper=$a card=$first lower=$b card=$second field=${field.afterRunFrame()}"
                }
            }
            assertEquals("SETUP: keyboard initially closed", false, upper.keyboardIsShown())
            val tap = w.main { field.afterRunFrame() }
            w.shell("input tap ${tap.centerX()} ${tap.centerY()}")
            w.await("SETUP: system IME for the lower field") {
                val shown = upper.keyboardIsShown()
                val focus = w.main { lower.hasWindowFocus() && field.isFocused }
                (shown && focus) to "shown=$shown focus=$focus"
            }
            w.await("lower root reports the keyboard") {
                w.main { (events.lastOrNull()?.first == "didShow") to "events=$events" }
            }
            val top = upper.keyboardTop()
            val (a, b) = w.main { upper.decor.afterRunFrame() to lower.window.decorView.afterRunFrame() }
            assertTrue("SETUP: upper=$a lower=$b keyboardTop=$top", a.bottom <= top && top in b.top until b.bottom)
            val actual = w.main { (root.afterRunFrame().bottom - top).coerceIn(0, root.height) }
            assertEquals("lower overlap", "didShow" to actual, w.main { events.last() })
            assertEquals("lower visible", true, w.main { root.handleKeyboardModuleCallTyped("isVisible") })
            assertEquals("upper stays closed", false to 0, w.main { upper.isOpen() to upper.height() })
            Log.i("UpperPane", "upper=$a lower=$b keyboardTop=$top lowerOverlap=$actual upperEvents=${w.main { upper.events.toList() }}")
            upper.back()
            w.await("Back closed only the keyboard") {
                val closed = !upper.keyboardIsShown()
                w.main {
                    (closed && lower.isInMultiWindowMode && events.lastOrNull() == ("didHide" to 0)) to
                        "closed=$closed split=${lower.isInMultiWindowMode} events=$events"
                }
            }
            upper.waitUntilQuiet()
            assertEquals("upper after Back", false to 0, w.main { upper.isOpen() to upper.height() })
            assertTrue("upper never heard a show", w.main { upper.events.none { it.first.endsWith("Show") } })
        }
    }
}
