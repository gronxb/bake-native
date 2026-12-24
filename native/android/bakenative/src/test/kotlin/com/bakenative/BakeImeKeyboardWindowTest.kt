package com.bakenative

import android.os.Looper
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowChoreographer
import java.time.Duration

/**
 * The first keyboard over a page with hidden bars. The keyboard's window comes below the status bar and grows by it when that
 * bar has gone. Until the keyboard's app has said its new inset, Android itself puts the keyboard 63 px higher: 930 for 867.
 * The page is told what Android says. The law: a movement starts only with a new height from Android that comes while none is
 * running, each start has its end, the last event is the right height, and nothing comes after it. So 867, 930, 867 is two
 * movements when the last one comes before the movement to 930 has ended, and three when it comes later.
 *
 * With adjustPan and adjustNothing Android sends the page no keyboard inset, so the page has to ask. There a height counts
 * when it is still there at Android's answer to the second question. A 930 that has gone by then is no movement.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeKeyboardWindowTest {
    private val hidden = ImeScreen("hidden bar", 1080, 2400, 0, 0, stableBar = 126)
    private val steps = listOf(
        hidden.copy(keyboard = 867, keyboardWindowTop = 63, keyboardSaid = 1470),
        hidden.copy(keyboard = 867, keyboardWindowTop = 0, keyboardSaid = 1470),
        hidden.copy(keyboard = 867, keyboardWindowTop = 0, keyboardSaid = 1533),
    )

    /**
     * How many movements belong to [steps] when the n-th height is there for [waits] n ms. From the order of Android's messages
     * only: it answers a question with the next frame, and each wait here is far shorter than a movement or far longer.
     */
    private fun movements(mode: Int, waits: List<Int>): Int {
        val hasToAsk = mode != LayoutParams.SOFT_INPUT_ADJUST_RESIZE
        var count = 0
        var isMoving = false
        var last = 0
        for ((step, wait) in steps.zip(waits)) {
            if (hasToAsk && wait < FRAME) continue
            if (step.truth != last && !isMoving) {
                count++
                isMoving = true
            }
            last = step.truth
            if (wait >= LONGER_THAN_A_MOVEMENT) isMoving = false
        }
        return count
    }

    /** What is wrong with [events] after [right] movements, or null. [later] is what comes when Android says nothing any more. */
    private fun complaint(events: List<Pair<String, Int>>, right: Int, later: List<Pair<String, Int>> = emptyList()): String? {
        val phases = events.map { it.first }.filter { it != "move" }
        return when {
            phases != List(right) { listOf("willShow", "didShow") }.flatten() -> "not $right movements: $phases"
            events.last() != "didShow" to 867 -> "the end is ${events.last()}"
            later.isNotEmpty() -> "after the end: $later"
            else -> null
        }
    }

    private fun ImePhone.pass(ms: Int) = repeat(ms / FRAME) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(FRAME.toLong()))
        followUp()
    }

    @Test
    fun theKeyboardsWindowThatGrowsEndsWithTheRightHeight() {
        val modes = listOf(LayoutParams.SOFT_INPUT_ADJUST_NOTHING, LayoutParams.SOFT_INPUT_ADJUST_PAN, LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        val wrong = modes.flatMap { mode ->
            // Before the first movement has ended, and after it. The same for the way back.
            listOf(0, 48, LONGER_THAN_A_MOVEMENT).flatMap { first -> listOf(0, 48, LONGER_THAN_A_MOVEMENT).map { first to it } }.mapNotNull { (first, second) ->
                // The page needs its first frames at once; from then on they come with the clock.
                ShadowChoreographer.setPaused(false)
                val phone = ImePhone(ImeCase("mode $mode", mode, listOf(hidden), false))
                ShadowChoreographer.setPaused(true)
                ShadowChoreographer.setFrameDelay(Duration.ofMillis(FRAME.toLong()))
                phone.root.imeState.movement.animationsAreOn = { true }
                for ((step, wait) in steps.zip(listOf(first, second, 0))) {
                    phone.systemHas(step)
                    // One message for each window that has something new.
                    while (true) {
                        val window = phone.behind().firstOrNull() ?: break
                        phone.tell(window)
                        phone.layOut(window)
                    }
                    phone.pass(wait)
                }
                phone.pass(2000)
                val events = phone.events.toList()
                phone.pass(2000)
                val complaint = complaint(events, movements(mode, listOf(first, second, LONGER_THAN_A_MOVEMENT)), phone.events.drop(events.size))
                phone.close()
                // A frame that still waits would keep the next activity from its first one.
                shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
                complaint?.let { "mode $mode, $first ms, $second ms: $it, $events" }
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** The check rejects each wrong answer. */
    @Test
    fun theCheckRejectsAWrongNumberOfMovements() {
        val long = LONGER_THAN_A_MOVEMENT
        val modes = listOf(LayoutParams.SOFT_INPUT_ADJUST_NOTHING, LayoutParams.SOFT_INPUT_ADJUST_PAN, LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        fun inEach(vararg waits: Int) = modes.map { movements(it, waits.toList()) }
        assertEquals("930 is still there at the answer", listOf(2, 2, 2), inEach(long, 48, long))
        assertEquals("930 is there for a whole movement", listOf(3, 3, 3), inEach(long, long, long))
        assertEquals("930 has gone before the answer", listOf(1, 1, 2), inEach(long, 0, long))
        val (gone, before, after) = listOf(0, 48, long).map { movements(LayoutParams.SOFT_INPUT_ADJUST_PAN, listOf(long, it, long)) }
        val one = listOf("willShow" to 0, "move" to 500, "didShow" to 867)
        assertNull(complaint(one, gone))
        assertNull(complaint(one + one, before))
        assertNull(complaint(one + one + one, after))
        assertNotNull("a movement to a height that has gone", complaint(one + one, gone))
        assertNotNull("none to a height that is still there", complaint(one, before))
        assertNotNull("three in the first case", complaint(one + one + one, before))
        assertNotNull("two in the second case", complaint(one + one, after))
        assertNotNull("a movement without a new height", complaint(one + one, movements(LayoutParams.SOFT_INPUT_ADJUST_RESIZE, listOf(0, 0, 0))))
        assertNotNull("a start without an end", complaint(one + ("willShow" to 867), before))
        assertNotNull("a start in a movement", complaint(one + ("willShow" to 867) + one, before))
        assertNotNull("the wrong end", complaint(one + ("willShow" to 867) + ("didShow" to 930), before))
        assertNotNull("something after the end", complaint(one + one, before, listOf("move" to 867)))
    }

    /** The rule above gives the numbers that the device showed. */
    @Test
    fun theModelHasTheNumbersOfTheDevice() {
        assertEquals(listOf(867, 930, 867), steps.map { it.truth })
        assertTrue(steps.all { it.keyboard == 867 })
    }

    private companion object {
        /** In ms. A movement takes 160. */
        const val LONGER_THAN_A_MOVEMENT = 400
        const val FRAME = 16
    }
}
