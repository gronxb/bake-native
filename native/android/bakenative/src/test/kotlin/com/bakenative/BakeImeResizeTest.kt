package com.bakenative

import android.os.Looper
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.lang.reflect.Modifier

/**
 * The screen turns or is split on Android 9 and 10. The system has the new size first, and each window learns of it a
 * little later. In between `getWindowVisibleDisplayFrame` gives the new frame less the old insets, while the window has its old size.
 * [ImePhone] is the model, with where each of its facts comes from.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29], qualifiers = WINDOW_400_BY_800)
class BakeImeResizeTest {
    /** The bar between two halves is dragged, and the window is one size behind in every frame, at one speed. */
    @Test
    fun aDraggedSplitEndsWithTheLastSizeAndAsksOnceForAFrame() {
        for (up in listOf(false, true)) for (keyboard in listOf(0, 300)) for (case in cases(keyboard = false).filter { "half" in it.name }) {
            val name = "${case.name}, keyboard $keyboard, up=$up"
            val sizes = (0..30).map { ImeScreen("size $it", 1080, 1137 + (if (up) -20 else 20) * it, 0, keyboard) }
            val phone = ImePhone(ImeCase(name, case.mode, sizes.take(1), case.extraFirst))
            val before = phone.events.toList()
            assertEquals(name, if (keyboard > 0) listOf("didShow" to keyboard) else emptyList(), before)
            phone.asked = 0
            phone.reads = 0
            sizes.drop(1).forEach(phone::frame)
            val windows = if (case.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING) 2 else 1
            println("$name: 30 sizes, asked ${phone.asked}, read ${phone.reads}")
            // Once for each size, and once more at the start, where the other window is laid out before the answer.
            assertTrue("$name: asked ${phone.asked}", phone.asked <= 30 + 1)
            // Each layout of a window reads each window once.
            assertTrue("$name: read ${phone.reads}", phone.reads <= 30 * windows * windows)
            assertEquals("$name: nothing while it is dragged", before, phone.events)
            if (windows == 2) assertEquals("$name: the host's window is left alone", 0, phone.askedPage)
            // It stands still, and the keyboard has another height there. Two layouts later the page knows it.
            val last = sizes.last().copy(keyboard = if (keyboard > 0) 340 else 0)
            phone.systemHas(last)
            // The system tells each window its last size. With adjustPan the question alone has to be enough.
            if (case.mode != LayoutParams.SOFT_INPUT_ADJUST_PAN) phone.tellAll()
            repeat(2) { phone.frame() }
            val after = if (keyboard > 0) before + ("didShow" to 340) else before
            assertEquals("$name: two layouts after it", after, phone.events)
            phone.asked = 0
            repeat(5) { phone.frame() }
            assertEquals("$name: no more questions", 0, phone.asked)
            assertEquals(name, after, phone.events)
            phone.close()
        }
    }

    /** The two windows are asked one after the other. */
    @Test
    fun aFrameThatChangesBetweenTheTwoAnswersIsNoKeyboard() {
        for (case in cases(keyboard = false).filter { it.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING }) {
            val phone = ImePhone(case)
            var turns = 0
            phone.systemHas(case.states[1])
            phone.beforeDecorAnswers = {
                turns++
                phone.systemHas(case.states[0])
            }
            phone.frame()
            assertTrue("the page's window was read", turns > 0)
            phone.beforeDecorAnswers = null
            phone.becomes(case.states[0])
            assertEquals(case.name, emptyList<Any>(), phone.events)
            phone.close()
        }
    }

    /** The window belongs to the host app. Asking for another layout gives it the attributes it has. */
    @Test
    fun theHostsWindowKeepsItsAttributes() {
        val controller = visibleActivity()
        val window = controller.get().window
        window.addFlags(LayoutParams.FLAG_KEEP_SCREEN_ON or LayoutParams.FLAG_SECURE)
        window.setSoftInputMode(LayoutParams.SOFT_INPUT_ADJUST_PAN or LayoutParams.SOFT_INPUT_STATE_VISIBLE)
        window.attributes = window.attributes.apply { screenBrightness = 0.5f; title = "Host" }
        val state = ImeBelow30State()
        repeat(2) {
            shadowOf(Looper.getMainLooper()).idle()
            val before = LayoutParams().apply { copyFrom(window.attributes) }
            assertFalse(window.decorView.isLayoutRequested)
            state.layOutAgain(window.decorView)
            assertTrue("a layout comes", window.decorView.isLayoutRequested)
            shadowOf(Looper.getMainLooper()).idle()
            assertSame("still the host's own", window.attributes, window.decorView.layoutParams)
            for (after in listOf(window.attributes, window.decorView.layoutParams as LayoutParams)) {
                assertEquals("every attribute", fields(before), fields(after))
                assertEquals("no attribute differs", 0, LayoutParams().apply { copyFrom(before) }.copyFrom(after))
                assertEquals(before.toString(), after.toString())
            }
        }
        controller.pause().stop().destroy()
    }

    /** All of them, also the ones that copyFrom() and toString() leave out. */
    private fun fields(params: LayoutParams): Map<String, Any?> =
        generateSequence<Class<*>>(params.javaClass) { it.superclass }.takeWhile { it != Any::class.java }
            .flatMap { it.declaredFields.asSequence() }
            .filter { !Modifier.isStatic(it.modifiers) && !it.isSynthetic && !it.name.startsWith("$$") }
            .associate { it.isAccessible = true; it.name to it.get(params).let { value -> if (value is IntArray) value.toList() else value } }

    /** Android throws for a view that is no window any more. */
    @Test
    fun aWindowThatHasGoneIsNoCrash() {
        val controller = visibleActivity()
        val decor = controller.get().window.decorView
        val state = ImeBelow30State()
        assertTrue(state.layOutAgain(decor))
        controller.pause().stop().destroy()
        assertFalse(state.layOutAgain(decor))
    }

    @Test
    fun aQuestionThatNobodyHeardIsNotAnsweredByTheNextLayout() {
        for (case in cases(keyboard = false).filter { it.mode != LayoutParams.SOFT_INPUT_ADJUST_NOTHING }) {
            val phone = ImePhone(case)
            phone.refuses = true
            phone.systemHas(case.states[1])
            repeat(3) { phone.frame() }
            assertEquals("${case.name}: each layout asks", 3, phone.asked)
            assertEquals(case.name, emptyList<Any>(), phone.events)
            phone.refuses = false
            phone.becomes(case.states[1])
            assertEquals(case.name, emptyList<Any>(), phone.events)
            phone.close()
        }
    }

    /** Nothing turns and nothing is split. The page here goes behind the bar, so an open keyboard of the bar's height would show. */
    @Test
    fun aPlainOpeningAndClosingIsToldInEachMode() {
        val closed = ImeScreen("closed", 1080, 2400, 126, 0)
        val open = closed.copy(name = "open", keyboard = 867)
        val wrong = cases(keyboard = false).filter { "half" in it.name }.mapNotNull { case ->
            val phone = ImePhone(ImeCase(case.name, case.mode, listOf(closed), case.extraFirst))
            repeat(2) {
                phone.becomes(open)
                phone.becomes(closed)
            }
            val isOpen = phone.root.imeBottomInsetPx
            phone.close()
            val right = listOf("didShow" to 867, "didHide" to 0, "didShow" to 867, "didHide" to 0)
            "${case.name.substringBefore(",")}, ${case.extraFirst}: ${phone.events}, inset $isOpen".takeIf { phone.events != right || isOpen != 0 }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /**
     * The extra window has heard of the new size and the one with the page has not. Its numbers contradict each other, so it is
     * asked too, once for each change, and with that the page knows it.
     */
    @Test
    fun aPageThatIsBehindIsAskedOnce() {
        for (keyboard in listOf(false, true)) for (case in cases(keyboard).filter { it.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING }) {
            val phone = ImePhone(case)
            for (state in case.states.drop(1)) {
                val name = "${case.name}, keyboard $keyboard, to ${state.name}"
                phone.askedPage = 0
                phone.systemHas(state)
                phone.tellExtra()
                repeat(10) { phone.frame() }
                assertEquals("$name: the page's window", 1, phone.askedPage)
                assertEquals(name, state.truth, phone.root.imeBottomInsetPx)
                phone.asked = 0
                repeat(20) { phone.frame() }
                assertEquals("$name: nothing more", 0, phone.asked)
            }
            val right = if (keyboard) case.states.map { "didShow" to it.keyboard } else emptyList()
            assertEquals(case.name, right, phone.events)
            phone.close()
        }
    }

    /**
     * A known limit: that layout brought nothing new. The page is told what the two windows say, here that the keyboard ends
     * below its old end, and no window is asked again. The next layout with other numbers corrects it.
     */
    @Test
    fun aPageThatStaysBehindIsToldWhatIsMeasuredUntilItsNextLayout() {
        for (case in cases(keyboard = true).filter { it.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING && "half" in it.name }) {
            val (whole, half) = case.states
            val phone = ImePhone(ImeCase(case.name, case.mode, listOf(half), case.extraFirst))
            phone.askedPage = 0
            phone.pageStaysBehind = true
            phone.systemHas(whole)
            phone.tellExtra()
            repeat(20) { phone.frame() }
            assertEquals("${case.name}: the page's window", 1, phone.askedPage)
            assertEquals(case.name, listOf("didShow" to 300, "didHide" to 0), phone.events)
            phone.pageStaysBehind = false
            phone.tellPage()
            repeat(3) { phone.frame() }
            assertEquals(case.name, listOf("didShow" to 300, "didHide" to 0, "didShow" to 867), phone.events)
            assertEquals("${case.name}: the page's window", 1, phone.askedPage)
            phone.close()
        }
    }

    /** A page that is behind, just before its window is asked. */
    private fun beforeTheLastQuestion(): ImePhone {
        val case = cases(keyboard = true).first { it.mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING && "half" in it.name }
        val (whole, half) = case.states
        val phone = ImePhone(ImeCase(case.name, case.mode, listOf(half), false))
        phone.askedPage = 0
        phone.asked = 0
        phone.systemHas(whole)
        phone.tellExtra()
        phone.layOut(phone.windows().last())
        while (!phone.hasPosted) assertTrue("a question comes", phone.followUp())
        assertEquals("not from inside a layout", 0, phone.askedPage)
        return phone
    }

    @Test
    fun aNewChangeTakesThePlaceOfTheQuestionThatIsOnItsWay() {
        val phone = beforeTheLastQuestion()
        phone.systemHas(phone.now.copy(keyboard = 700))
        phone.tellExtra()
        phone.windows().forEach(phone::layOut)
        repeat(10) { phone.frame() }
        assertEquals(1, phone.askedPage)
        assertEquals("didShow" to 700, phone.events.last())
        phone.close()
    }

    @Test
    fun aPageThatHasGoneAsksNothing() {
        val phone = beforeTheLastQuestion()
        (phone.root.parent as ViewGroup).removeView(phone.root)
        phone.runPosted()
        assertEquals(0, phone.askedPage)
        phone.close()
    }

    @Test
    fun aPageThatIsToldInTheMeantimeAsksNothing() {
        val phone = beforeTheLastQuestion()
        phone.tellPage()
        phone.layOut(phone.windows().first())
        repeat(5) { phone.frame() }
        assertEquals(0, phone.askedPage)
        assertEquals("didShow" to 867, phone.events.last())
        phone.close()
    }

    /** Other attributes than the owner's could change the window, and a page that closes needs nothing. What is measured is told. */
    @Test
    fun onlyAWindowWithItsOwnAttributesThatStaysIsAsked() {
        val changes = mapOf<String, (ImePhone) -> Unit>(
            "other attributes" to { it.setDecorParams(LayoutParams().apply { copyFrom(it.controller.get().window.attributes) }) },
            "finishing" to { it.controller.get().finish() },
        )
        for ((name, change) in changes) {
            val phone = beforeTheLastQuestion()
            assertTrue(phone.root.mayLayOutHost(phone.windows().first()))
            change(phone)
            assertFalse(name, phone.root.mayLayOutHost(phone.windows().first()))
            assertEquals("$name: ours until then", 2, phone.asked)
            repeat(10) { phone.frame() }
            assertEquals(name, 0, phone.askedPage)
            // The refused one starts the count again.
            assertEquals("$name: ours", 4, phone.asked)
            assertEquals(name, "didHide" to 0, phone.events.last())
            phone.asked = 0
            repeat(10) { phone.frame() }
            assertEquals("$name: no more questions", 0, phone.asked)
            phone.close()
        }
    }

    /** The real queue: not at once, and one that is still there is replaced. */
    @Test
    fun whatIsPostedTwiceRunsOnceAndLater() {
        val controller = visibleActivity()
        var runs = 0
        val action = Runnable { runs++ }
        val state = ImeBelow30State()
        repeat(2) { state.post(controller.get().window.decorView, action) }
        assertEquals(0, runs)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(1, runs)
        controller.pause().stop().destroy()
    }

    private fun cases(keyboard: Boolean): List<ImeCase> {
        fun height(px: Int) = if (keyboard) px else 0
        val whole = ImeScreen("whole", 1080, 2400, 126, height(867))
        val turned = ImeScreen("turned", 2400, 1080, 0, height(600))
        val half = ImeScreen("half", 1080, 1137, 0, height(300))
        val modes = mapOf(
            "adjustNothing" to LayoutParams.SOFT_INPUT_ADJUST_NOTHING, "adjustPan" to LayoutParams.SOFT_INPUT_ADJUST_PAN,
            "adjustResize" to LayoutParams.SOFT_INPUT_ADJUST_RESIZE,
        )
        return modes.flatMap { (name, mode) ->
            listOf(turned, half).flatMap { other ->
                listOf(false, true).filter { !it || name == "adjustNothing" }.map { extraFirst ->
                    ImeCase("$name, ${other.name}, extraFirst=$extraFirst", mode, listOf(whole, other, whole, other), extraFirst)
                }
            }
        }
    }

    @Test
    fun aTurnOrASplitWithoutAKeyboardSaysNothing() {
        val wrong = cases(keyboard = false).mapNotNull { case ->
            val phone = ImePhone(case)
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
            val phone = ImePhone(case)
            case.states.drop(1).forEach(phone::becomes)
            phone.close()
            "${case.name}: ${phone.events}".takeIf { phone.events != case.states.map { "didShow" to it.keyboard } }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
