package com.bakenative

import android.app.Activity
import android.graphics.Color
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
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
 * focus show the caret; a tap, a value of the app and another size leave the scroll; a line shows its start without
 * the focus.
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

    @Test
    fun aTapLeavesTheScrollAndTheNextKeyShowsTheCaret() {
        for (focused in listOf(true, false)) {
            for (part in 0..2) {
                // The first and the last line in view are cut. The tap goes to the first, a whole one and the last.
                val area = mount(multiline = true, lines, focused)
                val layout = checkNotNull(area.layout)
                val view = area.height - area.extendedPaddingTop - area.extendedPaddingBottom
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
                assertCaretInView(area)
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
                // The smaller field stays where it was; the larger one has less to scroll and still shows the end.
                if (index == 0) assertEquals(typed, field.scroll) else assertCaretInView(field)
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
