package com.bakenative

import android.util.Log
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** adjustPan with the real window manager: Android moves the whole window up for a field that the keyboard would cover. */
class BakeImePanDeviceTest {
    /** The root is below a view of the host, so it does not start where the window does. */
    @Test
    fun aPageThatTheSystemMovedUpIsToldWhatIsStillCovered() {
        val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_PAN)
        try {
            screen.placeFieldAtTheEnd()
            screen.lookBeforeEachFrame()
            repeat(3) { round ->
                screen.openKeyboard(screen.field)
                screen.waitUntilQuiet()
                val keyboardTop = screen.keyboardTop()
                val pan = screen.read { -IntArray(2).also(screen.decor::getLocationInWindow)[1] }
                val covered = maxOf(0, screen.read { screen.rootEnd() } - keyboardTop)
                val told = screen.read { Triple(screen.isOpen(), screen.height(), screen.events.lastOrNull()?.second) }
                Log.i(ImeTestScreen.TAG, "pan round=$round: moved up by $pan, keyboard from $keyboardTop, covered=$covered, told=$told, events=${screen.read { screen.events.toList() }}")
                assertTrue("round $round: the window has moved", pan > 0)
                val dp = computeKeyboardHeightDpRounded(covered, screen.root.density).toInt()
                assertEquals("round $round: open, height, last event", Triple<Boolean, Int, Int?>(true, dp, covered), told)
                // Another layout has the same result as none.
                screen.main { screen.root.requestLayout() }
                screen.waitUntilQuiet()
                assertEquals("round $round: after a layout", told, screen.read { Triple(screen.isOpen(), screen.height(), screen.events.lastOrNull()?.second) })
                screen.back()
                screen.waitForKeyboard(false)
                assertEquals("round $round: closed", listOf(false, 0, "didHide" to 0), screen.read { listOf(screen.isOpen(), screen.height(), screen.events.last()) })
                screen.main { screen.events.clear() }
            }
        } finally {
            screen.close()
        }
    }
}
