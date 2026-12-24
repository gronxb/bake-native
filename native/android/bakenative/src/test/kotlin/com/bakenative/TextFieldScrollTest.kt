package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.graphics.Rect
import android.os.Looper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.widget.FrameLayout
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A text longer than its field (#844). The expected scroll is what Chromium 159 does: an edit, a caret move and the
 * focus show the caret, many lines only as far as needed; a tap and a value of the app leave the scroll, and so does
 * another size, but a caret in view stays there for the keyboard; a line shows its start without the focus.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextFieldScrollTest {
    private val activity: Activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    private val host = createPointerTestHost(activity)
    private val page = BakeView(activity)
    private val main = shadowOf(Looper.getMainLooper())
    private val digits = "1234567890".repeat(20)
    private val lines = (1..9).joinToString("\n")

    init {
        activity.setContentView(page)
        host.setFrame(page, 0f, 0f, 400f, 600f)
        main.idle()
    }

    private fun style(field: BakeTextInput, borderArgb: Int = Color.GRAY) {
        host.setVisual(field, Color.WHITE, 6f, 6f, 6f, 6f, 1f, borderArgb, 1f, 0, 0f)
        host.setText(
            field, "", Color.BLACK, 15f, 400, 0, 0,
            insetTopDp = 6f, insetRightDp = 8f, insetBottomDp = 6f, insetLeftDp = 8f,
        )
    }

    /** Mounts a field with the calls of the core in their order: the frame first, the parent last (`host_apply.rs`). */
    private fun mount(multiline: Boolean, value: String = "", focused: Boolean = true): BakeTextInput {
        val field = if (multiline) BakeTextArea(activity) else BakeTextInput(activity)
        host.batchRegistry.commit {
            frame(field, 200f, if (multiline) 72f else 36f)
            style(field)
            field.applyControlValue(value, disabled = false)
            host.insertChild(page, field, 0)
        }
        frames()
        if (focused) assertTrue(field.requestFocus())
        frames()
        return field
    }

    private fun frame(field: BakeTextInput, width: Float, height: Float) = host.setFrame(field, 10f, 10f, width, height)

    /** Two frames of the window: a field can ask for the second one while it draws the first. */
    private fun frames() = repeat(2) {
        main.idle()
        page.viewTreeObserver.dispatchOnPreDraw()
    }

    private fun BakeTextInput.type(text: String) {
        val input: InputConnection = checkNotNull(onCreateInputConnection(EditorInfo()))
        for (letter in text) input.commitText(letter.toString(), 1)
        frames()
    }

    private fun blur(field: BakeTextInput) {
        page.isFocusableInTouchMode = true
        assertTrue(page.requestFocus())
        assertFalse(field.isFocused)
        frames()
    }

    private val BakeTextInput.scroll get() = scrollX to scrollY

    private fun BakeTextInput.tap(x: Float, y: Float) {
        val now = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(now, SystemClock.uptimeMillis(), action, x, y, 0)
            dispatchTouchEvent(event)
            event.recycle()
        }
        frames()
    }

    private fun assertCaretInView(field: BakeTextInput) {
        val layout = checkNotNull(field.layout)
        val line = layout.getLineForOffset(field.selectionEnd)
        val x = layout.getPrimaryHorizontal(field.selectionEnd) - field.scrollX
        val width = field.width - field.compoundPaddingLeft - field.compoundPaddingRight
        val height = field.height - field.extendedPaddingTop - field.extendedPaddingBottom
        assertTrue("caret at x $x of $width, scroll ${field.scrollX}", x >= -1f && x <= width + 1f)
        val top = layout.getLineTop(line) - field.scrollY
        val bottom = layout.getLineBottom(line) - field.scrollY
        val lineInView = top >= -1 && bottom <= height + 1
        assertTrue("caret line at $top to $bottom of $height, scroll ${field.scrollY}", lineInView)
    }

    private val BakeTextInput.viewHeight get() = height - extendedPaddingTop - extendedPaddingBottom

    /** The nearest scroll to [from] that shows the whole line of the caret. */
    private fun nearestScroll(field: BakeTextInput, from: Int): Int {
        val layout = checkNotNull(field.layout)
        val line = layout.getLineForOffset(field.selectionEnd)
        val top = layout.getLineTop(line)
        return if (from > top) top else maxOf(from, layout.getLineBottom(line) - field.viewHeight)
    }

    @Test
    fun aFieldHasNoOpenLayoutRequestAfterItsFirstFrame() {
        // TextView.bringPointIntoView scrolls nothing while the request is open.
        for (multiline in listOf(false, true)) {
            assertFalse("multiline $multiline", mount(multiline).isLayoutRequested)
        }
    }

    @Test
    fun typingAtTheEndShowsTheEnd() {
        val field = mount(multiline = false)
        field.type(digits)
        assertTrue("scroll ${field.scrollX}", field.scrollX > 0)
        assertCaretInView(field)
        val area = mount(multiline = true)
        area.type(lines)
        assertTrue("scroll ${area.scrollY}", area.scrollY > 0)
        assertCaretInView(area)
    }

    @Test
    fun aKeyAfterATextOfTheAppShowsTheEnd() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline)
            field.applyControlValue(text, disabled = false)
            frames()
            field.type("7")
            assertEquals(text + "7", field.text.toString())
            assertCaretInView(field)
        }
    }

    @Test
    fun aTapAtTheEndOfTheFieldPutsTheNextKeyAtTheEndOfTheText() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline)
            field.applyControlValue(text, disabled = false)
            frames()
            field.type("7")
            field.tap(field.width - 9f, field.height - 9f)
            field.type("8")
            assertEquals(text + "78", field.text.toString())
        }
    }

    @Test
    fun aTapPutsTheCaretUnderTheFingerInAScrolledField() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline)
            field.type(text)
            val layout = checkNotNull(field.layout)
            val room = maxOf(layout.getLineRight(0).toInt() - field.width, 0) to maxOf(layout.height - field.height, 0)
            // The text scrolled to its end, middle and start; in each a tap at the end, middle and start of the field.
            for (part in listOf(2, 1, 0)) {
                for (x in listOf(field.width - 12f, field.width / 2f, 12f)) {
                    field.scrollTo(room.first * part / 2, room.second * part / 2)
                    val y = field.height / 2f
                    val line = layout.getLineForVertical((y - field.extendedPaddingTop + field.scrollY).toInt())
                    val under = layout.getOffsetForHorizontal(line, x - field.compoundPaddingLeft + field.scrollX)
                    field.tap(x, y)
                    assertEquals("multiline $multiline, part $part, x $x", under, field.selectionEnd)
                    assertCaretInView(field)
                    // The next tap is not the second one of a double tap.
                    SystemClock.sleep(1000)
                }
            }
        }
    }

    /** The app writes while a Korean syllable is open (#771) and the user has scrolled the caret away. */
    private fun writeDuringASyllable(afterwards: (BakeTextInput) -> Unit) {
        val seenBy = ArrayList<String>()
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            for (end in listOf("ㄱ", "가나")) {
                val field = mount(multiline, text)
                checkNotNull(field.onCreateInputConnection(EditorInfo())).setComposingText("ㅎ", 1)
                frames()
                assertCaretInView(field)
                val seen = if (multiline) 0 to 18 else 100 to 0
                field.scrollTo(seen.first, seen.second)
                assertTrue("a syllable is open", BaseInputConnection.getComposingSpanStart(field.text) >= 0)
                field.applyControlValue(text + end, disabled = false)
                assertEquals("the syllable has ended", -1, BaseInputConnection.getComposingSpanStart(field.text))
                afterwards(field)
                seenBy += "multiline $multiline, $end: $seen to ${field.scroll}"
            }
        }
        throw AssertionError("SYLLABLE " + seenBy.joinToString("; "))
    }

    @Test
    fun aValueWrittenDuringASyllableLeavesTheScroll() = writeDuringASyllable { frames() }

    @Test
    fun aValueWrittenDuringASyllableDoesNotAskForTheCaret() = writeDuringASyllable { it.bringPointIntoView(it.selectionEnd) }

    @Test
    fun manyLinesScrollOnlyAsFarAsTheCaretLineNeeds() {
        val area = mount(multiline = true)
        area.type(lines)
        val layout = checkNotNull(area.layout)
        val end = layout.height - area.viewHeight
        for (from in listOf(0, end / 2, end)) {
            for (line in 0 until layout.lineCount) {
                // The caret starts on another line, so that each step moves it.
                area.setSelection(if (line == 0) area.length() else 0)
                frames()
                area.scrollTo(0, from)
                area.setSelection(layout.getLineStart(line))
                frames()
                assertEquals("from $from to line $line", nearestScroll(area, from), area.scrollY)
            }
        }
    }

    @Test
    fun aKeyThatMovesTheCaretAboveTheVisibleLinesShowsItsLine() {
        val area = mount(multiline = true)
        area.type(lines)
        for (step in 1..8) {
            val from = area.scrollY
            for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) {
                area.dispatchKeyEvent(KeyEvent(action, KeyEvent.KEYCODE_DPAD_UP))
            }
            frames()
            assertEquals("step $step", 8 - step, checkNotNull(area.layout).getLineForOffset(area.selectionEnd))
            assertEquals("step $step", nearestScroll(area, from), area.scrollY)
        }
        assertEquals(0 to 0, area.scroll)
    }

    @Test
    fun aLineHigherThanTheFieldShowsItsTop() {
        val area = mount(multiline = true, lines)
        host.batchRegistry.commit { frame(area, 200f, 24f) }
        frames()
        val layout = checkNotNull(area.layout)
        for (line in listOf(5, 2)) {
            assertTrue(layout.getLineBottom(line) - layout.getLineTop(line) > area.viewHeight)
            area.setSelection(layout.getLineStart(line))
            frames()
            assertEquals("line $line", layout.getLineTop(line), area.scrollY)
        }
    }

    @Test
    fun aTapLeavesTheScrollAndTheNextKeyShowsTheCaret() {
        for (focused in listOf(true, false)) {
            for (part in 0..2) {
                // The first and the last line in view are cut. The tap goes to the first, a whole one or the last.
                val area = mount(multiline = true, lines, focused)
                val layout = checkNotNull(area.layout)
                val view = area.viewHeight
                val from = layout.getLineTop(2) + layout.getLineBottom(0) / 2
                val last = layout.getLineForVertical(from + view - 1)
                assertTrue("line $last is whole", layout.getLineBottom(last) > from + view)
                area.scrollTo(0, from)
                area.tap(area.width / 2f, area.extendedPaddingTop + listOf(2, view / 2, view - 2)[part].toFloat())
                val line = listOf(2, layout.getLineForVertical(from + view / 2), last)[part]
                assertEquals("focused $focused, part $part", line, layout.getLineForOffset(area.selectionEnd))
                assertEquals("focused $focused, part $part", 0 to from, area.scroll)
                area.type("5")
                val expected = (1..9).joinToString("\n") { if (it == line + 1) "${it}5" else "$it" }
                assertEquals(expected, area.text.toString())
                assertEquals("focused $focused, part $part", nearestScroll(area, from), area.scrollY)
            }
        }
    }

    @Test
    fun aTapLeavesTheScrollOfOneLine() {
        val field = mount(multiline = false)
        field.type(digits)
        val from = field.scrollX / 2
        val view = field.width - field.compoundPaddingLeft - field.compoundPaddingRight
        for (x in listOf(2, view / 2, view - 2)) {
            field.scrollTo(from, 0)
            val under = checkNotNull(field.layout).getOffsetForHorizontal(0, (from + x).toFloat())
            field.tap(field.compoundPaddingLeft + x.toFloat(), field.height / 2f)
            assertEquals("x $x", under, field.selectionEnd)
            assertEquals("x $x", from to 0, field.scroll)
            SystemClock.sleep(1000)
        }
    }

    @Test
    fun aTapBelowTheTextGoesToTheLastLine() {
        val area = mount(multiline = true, "12\n34")
        val y = area.height - 7f
        assertTrue(checkNotNull(area.layout).height + area.extendedPaddingTop < y)
        area.tap(150f, y)
        assertEquals(5, area.selectionEnd)
        SystemClock.sleep(1000)
        area.tap(area.compoundPaddingLeft + 1f, y)
        assertEquals(3, area.selectionEnd)
        assertEquals(0 to 0, area.scroll)
    }

    @Test
    fun twoTapsAfterTypingManyLinesEndOnTheLastLine() {
        // tests/e2e/scenarios/text-onchange/long-text.e2e.ts
        val area = mount(multiline = true)
        area.type(lines + "0")
        area.tap(area.width / 4f, 16f)
        SystemClock.sleep(1000)
        area.tap(area.width * 3 / 4f, area.height - 9f)
        area.type("5")
        assertEquals(lines + "05", area.text.toString())
    }

    @Test
    fun aDragThatSelectsTextScrollsToItsEnd() {
        val area = mount(multiline = true, lines)
        area.setSelection(0)
        frames()
        assertEquals(0 to 0, area.scroll)
        val start = SystemClock.uptimeMillis()
        val x = area.compoundPaddingLeft + 2f
        val touch = { action: Int, y: Float ->
            val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, x, y, 0)
            area.dispatchTouchEvent(event)
            event.recycle()
        }
        touch(MotionEvent.ACTION_DOWN, area.height / 2f)
        // The long press selects the word under the finger, and the drag goes on from there.
        main.idleFor(1, TimeUnit.SECONDS)
        assertTrue("nothing is selected", area.hasSelection())
        // Far below the field, because Android selects some way above the finger.
        for (step in 1..14) {
            touch(MotionEvent.ACTION_MOVE, area.height / 2f + step * 10)
            frames()
        }
        assertTrue("${area.selectionStart} to ${area.selectionEnd}", area.selectionEnd - area.selectionStart > 2)
        assertTrue("scroll ${area.scrollY}, selected to ${area.selectionEnd}", area.scrollY > 0)
        assertCaretInView(area)
        val scrolled = area.scroll
        touch(MotionEvent.ACTION_UP, area.height / 2f + 140)
        frames()
        assertEquals(scrolled, area.scroll)
    }

    @Test
    fun aCaretInViewStaysInViewWhenTheKeyboardTakesHeight() {
        // Chromium scrolls to the caret when the keyboard opens (ScrollFocusedEditableElementIntoView).
        val area = mount(multiline = true, lines, focused = false)
        area.scrollTo(0, 45)
        area.tap(area.width / 2f, area.height - 9f)
        host.batchRegistry.commit { frame(area, 200f, 40f) }
        frames()
        assertCaretInView(area)
        // The user scrolled away from the caret: it does not pull the text back.
        host.batchRegistry.commit { frame(area, 200f, 72f) }
        frames()
        area.scrollTo(0, 0)
        host.batchRegistry.commit { frame(area, 200f, 40f) }
        frames()
        assertEquals(0 to 0, area.scroll)
    }

    @Test
    fun theViewsAroundTheFieldAreAskedToShowTheCaretWhereItIsDrawn() {
        val asked = Rect()
        val around = object : FrameLayout(activity) {
            override fun requestChildRectangleOnScreen(child: View, rectangle: Rect, immediate: Boolean): Boolean {
                asked.set(rectangle)
                return super.requestChildRectangleOnScreen(child, rectangle, immediate)
            }
        }
        (page.parent as ViewGroup).removeView(page)
        around.addView(page)
        activity.setContentView(around)
        main.idle()
        val area = mount(multiline = true, lines)
        val layout = checkNotNull(area.layout)
        for (line in listOf(1, 5, 3)) {
            asked.setEmpty()
            area.setSelection(layout.getLineStart(line))
            frames()
            val top = area.top + area.extendedPaddingTop - area.scrollY + layout.getLineTop(line)
            assertEquals("line $line", top, asked.top)
            assertEquals("line $line", top + layout.getLineBottom(line) - layout.getLineTop(line), asked.bottom)
        }
    }

    @Test
    fun aCaretInTheMiddleComesIntoView() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline, text)
            for (at in listOf(text.length, text.length / 2, 0)) {
                field.setSelection(at)
                frames()
                assertCaretInView(field)
            }
        }
    }

    @Test
    fun aFieldWithoutFocusShowsItsStart() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline, text, focused = false)
            assertFalse(field.isFocused)
            assertEquals(0 to 0, field.scroll)
        }
    }

    @Test
    fun aLongTextOfTheAppShowsItsStartInAFieldWithTheFocus() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline)
            field.applyControlValue(text, disabled = false)
            frames()
            assertEquals(0 to 0, field.scroll)
        }
    }

    @Test
    fun theFocusShowsTheCaret() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline, text, focused = false)
            assertEquals(0 to 0, field.scroll)
            assertTrue(field.requestFocus())
            frames()
            assertTrue(field.scrollX + field.scrollY > 0)
            assertCaretInView(field)
        }
    }

    @Test
    fun aLineWithoutTheFocusGoesBackToItsStartAndManyLinesStay() {
        val field = mount(multiline = false)
        field.type(digits)
        blur(field)
        assertEquals(0 to 0, field.scroll)

        val area = mount(multiline = true)
        area.type(lines)
        val atEnd = area.scroll
        assertTrue("$atEnd", atEnd.second > 0)
        blur(area)
        assertEquals(atEnd, area.scroll)
        area.applyControlValue(lines + "\n" + lines, disabled = false)
        frames()
        assertEquals(atEnd, area.scroll)
    }

    @Test
    fun aValueTheAppWritesInAnswerToAKeyKeepsTheCaretInView() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            for (sameFrame in listOf(true, false)) {
                val field = mount(multiline)
                field.setInputHandler { if (sameFrame) field.applyControlValue("$it.", disabled = false) }
                for (letter in text) {
                    field.type(letter.toString())
                    if (!sameFrame) field.applyControlValue(field.text.toString().uppercase(), disabled = false)
                    frames()
                }
                assertCaretInView(field)
            }
        }
    }

    @Test
    fun aShorterTextOfTheAppIsNotLeftOutsideTheField() {
        for (focused in listOf(true, false)) {
            for ((multiline, text) in listOf(false to digits, true to lines)) {
                val field = mount(multiline)
                field.type(text)
                if (!focused) blur(field)
                val before = field.scroll
                val shorter = if (multiline) lines.dropLast(6) else digits.take(80)
                field.applyControlValue(shorter, disabled = false)
                frames()
                if (focused) {
                    assertTrue("${field.scroll}", field.scroll != before && field.scrollX + field.scrollY > 0)
                    assertCaretInView(field)
                }
                field.applyControlValue("ok", disabled = false)
                frames()
                assertEquals(0 to 0, field.scroll)
            }
        }
    }

    @Test
    fun anotherSizeKeepsTheScrollInsideTheTextAndTheNextKeyShowsTheCaret() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline)
            field.type(text)
            val typed = field.scroll
            val sizes = if (multiline) listOf(200f to 40f, 200f to 100f) else listOf(90f to 36f, 320f to 36f)
            for ((index, size) in sizes.withIndex()) {
                host.batchRegistry.commit { frame(field, size.first, size.second) }
                frames()
                // A narrower line stays where it was; the larger field has less to scroll and still shows the end.
                if (index == 0 && !multiline) assertEquals(typed, field.scroll) else assertCaretInView(field)
            }
            field.type("7")
            assertCaretInView(field)
            field.scrollTo(0, 0)
            host.batchRegistry.commit { frame(field, sizes[0].first, sizes[0].second) }
            frames()
            assertEquals(0 to 0, field.scroll)
            field.type("8")
            assertCaretInView(field)
        }
    }

    @Test
    fun aCommitThatChangesTheTextAndTheSizeLosesNeither() {
        for (sizeFirst in listOf(true, false)) {
            val area = mount(multiline = true)
            area.type("1")
            host.batchRegistry.commit {
                val size = { frame(area, 120f, 54f) }
                if (sizeFirst) size()
                area.applyControlValue("$digits\n$lines", disabled = false)
                // Another padding: the text gets another width in the same commit.
                host.setText(
                    area, "", Color.BLACK, 15f, 400, 0, 0,
                    insetTopDp = 4f, insetRightDp = 20f, insetBottomDp = 4f, insetLeftDp = 20f,
                )
                if (!sizeFirst) size()
            }
            frames()
            assertFalse(area.isLayoutRequested)
            assertEquals(120 to 54, area.width to area.height)
            assertEquals(80, checkNotNull(area.layout).width)
            assertEquals("$digits\n$lines", area.layout.text.toString())
            assertEquals(0 to 0, area.scroll)
            area.type("7")
            assertCaretInView(area)
        }
    }

    @Test
    fun aFieldMountedWithoutASizeShowsTheCaretOnceItHasOne() {
        val field = mount(multiline = false, digits)
        host.batchRegistry.commit { frame(field, 0f, 0f) }
        frames()
        field.type("7")
        host.batchRegistry.commit { frame(field, 200f, 36f) }
        frames()
        assertCaretInView(field)
    }

    @Test
    fun rightToLeftTextFollowsTheCaret() {
        val field = mount(multiline = false)
        field.type("\u05e9\u05dc\u05d5\u05dd ".repeat(30))
        assertCaretInView(field)
        val atEnd = field.scrollX
        field.setSelection(0)
        frames()
        assertCaretInView(field)
        assertTrue("the start is to the right of the end: $atEnd, ${field.scrollX}", field.scrollX > atEnd)
    }

    @Test
    fun rightToLeftTextOfTheAppShowsItsStart() {
        val text = "\u05e9\u05dc\u05d5\u05dd ".repeat(30)
        for (focused in listOf(true, false)) {
            val field = mount(multiline = false, focused = focused)
            field.applyControlValue(text, disabled = false)
            frames()
            val layout = checkNotNull(field.layout)
            val view = field.width - field.compoundPaddingLeft - field.compoundPaddingRight
            assertEquals("focused $focused", layout.getLineRight(0), (field.scrollX + view).toFloat(), 1f)
        }
    }

    @Test
    fun aCommitThatLeavesTheFieldAloneKeepsWhatTheUserScrolledTo() {
        for ((multiline, text) in listOf(false to digits, true to lines)) {
            val field = mount(multiline, text)
            field.type("7")
            assertTrue(field.scrollX + field.scrollY > 0)
            field.scrollTo(0, 0)
            repeat(3) {
                host.batchRegistry.commit {
                    frame(field, 200f, if (multiline) 72f else 36f)
                    // The border of the focus, for example: the same box in another color.
                    style(field, if (it % 2 == 0) Color.BLUE else Color.GRAY)
                    field.applyControlValue(text + "7", disabled = false)
                }
                frames()
                assertEquals(0 to 0, field.scroll)
            }
            field.type("8")
            assertCaretInView(field)
        }
    }
}
