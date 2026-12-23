package com.bakenative

import android.view.View
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.random.Random

/**
 * The law of the keyboard below API 30: when the system has told each window its last size and insets, the page knows how far
 * the keyboard reaches into its window after at most [FOLLOW_UPS] more layouts of ours, and then nothing asks any more.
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

    private fun ImePhone.complaint(followUps: Int): String? {
        val told = root.imeBottomInsetPx
        val last = events.lastOrNull { it.first == "didShow" || it.first == "didHide" }
        val isRight = if (now.truth > 0) last == "didShow" to minOf(now.truth, now.pageEnd - now.pageTop) else last == null || last == "didHide" to 0
        asked = 0
        // As while the page scrolls or something in it moves.
        repeat(20) { windows().forEach(::layOut) }
        return "told $told and $last, right is ${now.truth}, $followUps follow-ups, then asked $asked"
            .takeIf { told != now.truth || !isRight || followUps > FOLLOW_UPS || asked > 0 }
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

    private companion object {
        const val FOLLOW_UPS = 2
        const val RUNS = 60
    }
}
