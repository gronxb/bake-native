package com.bakenative

import android.view.View
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.random.Random

/**
 * The law of the keyboard below API 30: when the system has told each window its last size and insets, the page knows how far
 * the keyboard reaches into its window after at most [FOLLOW_UPS] more layouts of ours, and then nothing asks any more.
 * Two cases have their own limit, one more:
 * - The host changes the mode. The extra window goes or comes then, and what one window has said does not count for the other.
 * - A window whose two ends never agree, which no known phone has. When the screen goes back to what the windows were told
 *   before, no message comes, so the first layout only sees the change. Where the ends agree one more layout confirms it, here two.
 * [ImePhone] is the model, with where each of its facts comes from.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeOrderTest {
    private val modes = mapOf(
        "adjustNothing" to LayoutParams.SOFT_INPUT_ADJUST_NOTHING, "adjustPan" to LayoutParams.SOFT_INPUT_ADJUST_PAN,
        "adjustResize" to LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
    )
    private val portrait = ImeScreen("portrait", 1080, 2400, 126, 0)
    private val screens = listOf(
        portrait,
        ImeScreen("landscape", 2400, 1080, 0, 0),
        portrait.copy(name = "hidden bar", bar = 0, stableBar = 126),
        portrait.copy(name = "upper half", pageEnd = 1155),
        // Not measured: the same rules for a task that ends at the bottom of the screen.
        portrait.copy(name = "lower half", pageTop = 1245),
        // Not measured: a task in the middle of the screen.
        portrait.copy(name = "freeform", pageTop = 300, pageEnd = 1800),
        // No known window: the two ends never agree, so nothing may wait for that.
        portrait.copy(name = "page ends above", pageTop = 300, pageEnd = 1800, extraEndIfOther = 2274),
    )

    private val modeChanges = modes.flatMap { (from, a) -> modes.filterValues { it != a }.map { (to, b) -> "$from to $to" to (a to b) } }

    /** Closed, a usual one, and one that is nearly as high as the screen allows. */
    private fun ImeScreen.keyboards() = if (height == 1080) listOf(0, 560) else listOf(0, 751, 867, 1500)

    /** Tells the windows that are behind, one after the other, and gives our own questions their answer. The number of those. */
    private fun ImePhone.rest(order: (List<View>) -> List<View> = { it }): Int {
        while (true) {
            val window = order(behind()).firstOrNull() ?: break
            tell(window)
            layOut(window)
        }
        var followUps = 0
        while (followUps < 20 && followUp()) followUps++
        return followUps
    }

    private val ImeScreen.endsNeverAgree get() = extraEnd != pageEnd - pageBar

    private fun ImePhone.complaint(followUps: Int, atMost: Int = if (now.endsNeverAgree) FOLLOW_UPS + 1 else FOLLOW_UPS): String? {
        val told = root.imeBottomInsetPx
        val last = events.lastOrNull { it.first == "didShow" || it.first == "didHide" }
        val isRight = if (now.truth > 0) last == "didShow" to minOf(now.truth, now.pageEnd - now.pageTop) else last == null || last == "didHide" to 0
        asked = 0
        // As while the page scrolls or something in it moves.
        repeat(20) { windows().forEach(::layOut) }
        return "told $told and $last, right is ${now.truth}, $followUps follow-ups, then asked $asked"
            .takeIf { told != now.truth || !isRight || followUps > atMost || asked > 0 }
    }

    /** Every kind of window with a keyboard that is closed, ends below the page, and covers a part of it. */
    @Test
    fun aPlainOpeningAndClosingIsRightInEveryWindow() {
        val wrong = modes.flatMap { (name, mode) ->
            screens.mapNotNull { screen ->
                val phone = ImePhone(ImeCase(name, mode, listOf(screen), false))
                val complaint = (screen.keyboards() + 0).firstNotNullOfOrNull { keyboard ->
                    phone.systemHas(screen.copy(keyboard = keyboard))
                    phone.complaint(phone.rest())?.let { "keyboard $keyboard: $it" }
                }
                val askedPage = if (mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING) phone.askedPage else 0
                phone.close()
                (complaint ?: "the page's window was asked".takeIf { askedPage > 0 })?.let { "$name, ${screen.name}, $it" }
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** Changes come before the windows have heard of the ones before, and layouts come at any time. */
    @Test
    fun afterTheLastChangeThePageIsRightInAnyOrder() {
        val wrong = modes.mapNotNull { (name, mode) ->
            val failed = (1..RUNS).mapNotNull { seed -> run(name, mode, seed)?.let { "seed $seed: $it" } }
            if (failed.isEmpty()) null else "$name: ${failed.size} of $RUNS runs wrong, first $failed".take(900)
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    private fun run(name: String, mode: Int, seed: Int): String? {
        val random = Random(seed)
        val phone = ImePhone(ImeCase(name, mode, listOf(portrait), false))
        val story = mutableListOf<String>()
        try {
            repeat(6) {
                repeat(random.nextInt(1, 6)) {
                    val before = phone.now to phone.field.isFocused
                    when (random.nextInt(8)) {
                        0, 1 -> screens.random(random).let { phone.systemHas(it.copy(keyboard = if (phone.field.isFocused) it.keyboards().random(random) else 0)) }
                        2, 3 -> phone.systemHas(phone.now.copy(keyboard = if (phone.field.isFocused) phone.now.keyboards().random(random) else 0))
                        4 -> phone.behind().randomOrNull(random)?.let { phone.tell(it); phone.layOut(it) }
                        5 -> phone.windows().random(random).let(phone::layOut)
                        6 -> phone.followUp()
                        // Without a field no keyboard comes up, and an open one goes away. The extra window comes and goes with them.
                        else -> if (phone.field.isFocused) {
                            phone.systemHas(phone.now.copy(keyboard = 0))
                            phone.focus(false)
                        } else {
                            phone.focus(true)
                        }
                    }
                    if (before != phone.now to phone.field.isFocused) phone.askedPage = 0
                    story += "${phone.now.name}/${phone.now.keyboard}${if (phone.field.isFocused) "" else "/no field"}"
                    if (mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING && phone.askedPage > 1) return "the page's window was asked ${phone.askedPage} times after $story"
                }
                phone.complaint(phone.rest { it.shuffled(random) })?.let { return "$it after ${story.takeLast(6)}" }
            }
            return null
        } finally {
            phone.close()
        }
    }

    /**
     * The host changes the mode while the keyboard is open or changes. When it takes adjustNothing away the extra window closes with
     * its question, and from then on the page's own window has to say it. When it sets adjustNothing an extra window comes.
     */
    @Test
    fun aHostThatChangesTheModeIsFollowedInAnyOrder() {
        val wrong = modeChanges.mapNotNull { (name, change) ->
            val (from, to) = change
            val failed = (1..RUNS).mapNotNull { seed -> changeMode(from, to, seed)?.let { "seed $seed: $it" } }
            if (failed.isEmpty()) null else "$name: ${failed.size} of $RUNS runs wrong, first $failed".take(900)
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** The shortest of those orders: the page's window hears of it first, then the extra one, which closes with its question. */
    @Test
    fun aChangeTogetherWithTheModeIsToldWhenThePageHearsOfItFirst() {
        val wrong = modeChanges.flatMap { (name, change) ->
            val (from, to) = change
            listOf(0, 751, 867).mapNotNull { keyboard ->
                val phone = ImePhone(ImeCase(name, from, listOf(portrait.copy(keyboard = 867)), false))
                phone.changeMode(to)
                phone.systemHas(portrait.copy(keyboard = keyboard))
                val complaint = phone.complaint(phone.rest(), atMost = FOLLOW_UPS + 1)
                if (keyboard > 0 || to != LayoutParams.SOFT_INPUT_ADJUST_NOTHING) assertEquals("$name: the extra window", to == LayoutParams.SOFT_INPUT_ADJUST_NOTHING, phone.extra() != null)
                // Then nothing opens or closes any more.
                val extra = phone.extra()
                assertTrue("$name: one window for one change", phone.extrasSeen <= 1)
                repeat(5) { phone.frame() }
                assertSame("$name: the same window", extra, phone.extra())
                phone.close()
                complaint?.let { "$name, 867 to $keyboard: $it" }
            }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /**
     * Only the invented window has such ends, so the second limit is for no other. Random orders that were wrong once: in seven the
     * host's window was asked twice for one change while another window had the focus, 1106 and 1493 are the second limit.
     */
    @Test
    fun ordersThatWereWrongOnce() {
        assertEquals(listOf("page ends above"), screens.filter { it.endsNeverAgree }.map { it.name })
        val wrong = listOf(268, 518, 529, 748, 1050, 1106, 1493, 1871, 2911).mapNotNull { seed ->
            run("adjustNothing", LayoutParams.SOFT_INPUT_ADJUST_NOTHING, seed)?.let { "seed $seed: $it" }
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /**
     * With a hidden bar the page's window hears of a keyboard for a dialog of the host also with adjustNothing. With the bar it
     * does not, and then it is not asked. A named limit.
     */
    @Test
    fun aKeyboardForAnotherWindowIsToldWhereThePageCanHearOfIt() {
        for ((name, mode) in modes) for (screen in listOf(portrait, portrait.copy(name = "hidden bar", bar = 0, stableBar = 126))) {
            val phone = ImePhone(ImeCase(name, mode, listOf(screen), false))
            phone.focus(false)
            phone.windowFocus(false)
            phone.asked = 0
            phone.systemHas(screen.copy(keyboard = 867))
            phone.rest()
            val hears = mode != LayoutParams.SOFT_INPUT_ADJUST_NOTHING || screen.bar == 0
            assertEquals("$name, ${screen.name}", if (hears) 867 else 0, phone.root.imeBottomInsetPx)
            if (!hears) assertEquals("$name, ${screen.name}: asked", 0, phone.asked)
            phone.close()
        }
    }

    /**
     * A window whose mode came late, and views that come and go in it while the keyboard is open. The page is told the same height
     * with the host's mode and with the system's, hears no other event, and the host's window is asked at most once for each change.
     */
    @Test
    fun aModeThatTheSystemForgetsChangesNothingForThePage() {
        for ((name, mode) in modes) {
            for (keyboard in listOf(0, 867)) {
                val phone = ImePhone(ImeCase(name, mode, listOf(portrait.copy(keyboard = keyboard)), false))
                assertEquals(name, null, phone.complaint(phone.rest()))
                val events = phone.events.toList()
                repeat(10) { round ->
                    phone.askedPage = 0
                    phone.systemForgetsTheMode()
                    val complaint = phone.complaint(phone.rest())
                    assertEquals("$name, $keyboard, round $round", null, complaint)
                    assertTrue("$name, $keyboard, round $round: asked ${phone.askedPage}", phone.askedPage <= 1)
                }
                assertEquals("$name, $keyboard", events, phone.events)
                phone.close()
            }
        }
    }

    private fun changeMode(from: Int, to: Int, seed: Int): String? {
        val random = Random(seed)
        val phone = ImePhone(ImeCase("mode", from, listOf(portrait.copy(keyboard = 867)), false))
        val story = mutableListOf<String>()
        try {
            val changes = listOf("mode" to { phone.changeMode(to) }) +
                List(random.nextInt(0, 3)) { listOf(0, 751, 867).random(random) }.map { "keyboard $it" to { phone.systemHas(portrait.copy(keyboard = it)) } }
            for ((name, change) in changes.shuffled(random)) {
                change()
                story += name
                repeat(random.nextInt(0, 5)) {
                    when (random.nextInt(3)) {
                        0 -> phone.behind().randomOrNull(random)?.let { phone.tell(it); phone.layOut(it); story += "told" }
                        1 -> phone.windows().random(random).let(phone::layOut)
                        else -> if (phone.followUp()) story += "answer"
                    }
                }
            }
            // One more than usual, see the law: after the extra window has gone, the page's own window is asked too.
            return phone.complaint(phone.rest { it.shuffled(random) }, atMost = FOLLOW_UPS + 1)?.let { "$it, extra window ${phone.extra() != null}, after $story" }
        } finally {
            phone.close()
        }
    }

    private companion object {
        const val FOLLOW_UPS = 2
        const val RUNS = 60
    }
}
