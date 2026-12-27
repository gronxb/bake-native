package com.bakenative

import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager.LayoutParams
import android.widget.FrameLayout
import java.io.Closeable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A host passes Back to the root. A marker at the bottom follows the height the page hears. */
class BackRoomDeviceTest {
    private enum class Back { ONCE, TWICE, DURING_CLOSE }

    @Test fun oneBackClearsTheRoom() = exercise(Back.ONCE)
    @Test fun aSecondBackDoesNotRepeatTheHide() = exercise(Back.TWICE)
    @Test fun backDuringCloseFinishesOnce() = exercise(Back.DURING_CLOSE)

    private fun exercise(which: Back) {
        val w = AfterRunWindows()
        w.requireWindowApi()
        w.withKeyboard {
            val s = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING, ImeTestPlainActivity::class.java)
            Closeable { s.close() }.use {
                val marker = w.main {
                    s.hostField.visibility = View.GONE
                    s.parent.setPadding(30, 40, 30, 40)
                    View(s.activity).also {
                        s.parent.addView(it, FrameLayout.LayoutParams(50, 8, Gravity.BOTTOM))
                    }
                }
                s.lookBeforeEachFrame()
                w.await("SETUP: inset card and bottom marker") {
                    w.main {
                        val frame = s.root.afterRunFrame()
                        val decor = s.decor.afterRunFrame()
                        val bottom = marker.afterRunFrame().bottom
                        (frame.top > decor.top && frame.left > decor.left && frame.bottom < decor.bottom &&
                            frame.bottom == bottom && frame.contains(s.field.afterRunFrame())) to
                            "card=$frame decor=$decor marker=$bottom"
                    }
                }
                val before = w.main { marker.afterRunFrame() }
                var sentDuringClose = false
                var secondBackError: Throwable? = null
                w.main {
                    val prior = checkNotNull(s.root.imeState.keyboardEventForTest)
                    s.root.imeState.keyboardEventForTest = { phase, height ->
                        prior(phase, height)
                        marker.translationY = -height.toFloat()
                        if (which == Back.DURING_CLOSE && phase == "willHide") {
                            s.root.post {
                                runCatching {
                                    sentDuringClose = s.events.none { it.first == "didHide" } &&
                                        (s.root.imeState.movement.motion?.isRunning == true || s.root.imeState.imeInsetsGate.isAnimating)
                                    if (sentDuringClose) s.root.handleBackPress()
                                }.onFailure { secondBackError = it }
                            }
                        }
                    }
                }
                val tap = w.main { s.field.afterRunFrame() }
                w.shell("input tap ${tap.centerX()} ${tap.centerY()}")
                s.waitForKeyboard(true)
                s.waitUntilQuiet()
                val top = s.keyboardTop()
                val expected = before.bottom - top
                assertTrue("SETUP: IME top=$top marker=$before", expected > 0 && w.main { s.field.isFocused && s.isOpen() })
                assertEquals("room while open", top, w.main { marker.afterRunFrame().bottom })
                assertEquals("reported opening", "didShow" to expected, w.main { s.events.last() })
                fun heightDp() = w.main { (s.root.handleKeyboardModuleCallTyped("getHeight") as Number).toDouble() }
                assertEquals("page reading in dp", expected / s.root.density.toDouble(), heightDp(), 0.01)
                if (which == Back.DURING_CLOSE) {
                    w.shell("input keyevent KEYCODE_BACK")
                } else {
                    assertTrue("the host Back reaches an open IME", w.main { s.root.handleBackPress() })
                }
                s.waitForKeyboard(false)
                s.waitUntilQuiet()
                if (which == Back.TWICE) {
                    w.main { s.root.handleBackPress() }
                    s.waitUntilQuiet()
                }
                w.main { secondBackError }?.let { throw it }
                if (which == Back.DURING_CLOSE) assertTrue("SETUP: Back inside the closing animation", w.main { sentDuringClose })
                val ends = w.main { s.events.filter { it.first.startsWith("did") } }
                Log.i("BackRoom", "$which marker=$before imeTop=$top events=$ends")
                assertEquals(listOf("didShow" to expected, "didHide" to 0), ends)
                assertEquals("keyboard closed", false to 0.0, w.main { s.isOpen() } to heightDp())
                assertEquals("no room reserved", before, w.main { marker.afterRunFrame() })
            }
        }
    }
}
