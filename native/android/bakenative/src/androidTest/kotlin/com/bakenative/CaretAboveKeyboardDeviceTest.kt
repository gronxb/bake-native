package com.bakenative

import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
import android.view.WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
import android.widget.LinearLayout
import android.widget.ScrollView
import org.junit.Assert.assertTrue
import org.junit.Test

/** A real tap on a field at the bottom of the window (#844). The line with the caret ends above the keyboard that opens. */
class CaretAboveKeyboardDeviceTest {
    /** The window gets lower and the ScrollView of the host shows the whole field. */
    @Test
    fun aTappedFieldInAScrollViewOfTheHost() = everyCase(FIELDS) { check(it, SOFT_INPUT_ADJUST_RESIZE, inHostScroll = true) }

    /**
     * A field higher than the room above the keyboard. The ScrollView cannot show all of it, so a key has to ask for the
     * line with the caret.
     */
    @Test
    fun aKeyInAFieldHigherThanTheRoomAboveTheKeyboard() = check(HIGH, SOFT_INPUT_ADJUST_RESIZE, inHostScroll = true)

    /** Our own page scrolls nothing for the keyboard (#402): Android moves the window to the caret. */
    @Test
    fun aTappedFieldInOurScrollPage() = everyCase(FIELDS) { check(it, SOFT_INPUT_ADJUST_PAN, inHostScroll = false) }

    private fun check(kind: String, mode: Int, inHostScroll: Boolean) {
        val screen = ImeTestScreen(mode)
        try {
            val activity = screen.activity
            lateinit var root: BakeNativeRootView
            lateinit var visible: View
            screen.main {
                root = try {
                    BakeNativeRootView.skipNativeInitForTest = true
                    BakeNativeRootView(activity)
                } finally {
                    BakeNativeRootView.skipNativeInitForTest = false
                }
                visible = if (inHostScroll) {
                    val column = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }
                    column.addView(root, LinearLayout.LayoutParams(MATCH_PARENT, screen.decor.height))
                    column.addView(View(activity), LinearLayout.LayoutParams(MATCH_PARENT, screen.decor.height))
                    ScrollView(activity).apply { addView(column) }
                } else {
                    root
                }
                activity.setContentView(visible)
            }
            screen.waitFor("the new page is laid out") { root.isLaidOut && root.height > 0 && visible.height > 0 }

            var lines = if (kind == LINES) 4 else 1
            lateinit var field: BakeTextInput
            screen.main {
                field = if (kind == ONE_LINE) BakeTextInput(activity) else BakeTextArea(activity)
                if (kind == HIGH) lines = (visible.height - 120) / field.lineHeight
                root.pageScrollView.addView(field)
                val height = lines * field.lineHeight + 40
                val end = visible.height - 40
                field.applyFrame(40, end - height, 640, end)
                field.applyControlValue(if (kind == ONE_LINE) "12345" else (1..maxOf(9, lines)).joinToString("\n"), disabled = false)
            }
            screen.waitFor("the field is laid out") { field.width == 600 && field.layout != null }

            /** The top and the bottom of a line on the screen. */
            fun line(number: Int): Pair<Int, Int> {
                val at = IntArray(2)
                field.getLocationOnScreen(at)
                val start = at[1] + field.totalPaddingTop - field.scrollY
                return start + field.layout.getLineTop(number) to start + field.layout.getLineBottom(number)
            }
            val (x, tapped) = screen.read {
                val at = IntArray(2)
                field.getLocationOnScreen(at)
                at[0] + 200 to line(lines - 1).let { (top, bottom) -> (top + bottom) / 2 }
            }
            screen.shell("input tap $x $tapped")
            screen.waitFor("the tap gives the focus") { field.isFocused }
            screen.waitForKeyboard(true)
            val keyboard = screen.keyboardTop()

            fun caret() = field.layout.getLineForOffset(field.selectionEnd).let { it to line(it) }
            if (kind == HIGH) {
                // For the log: where the tap alone leaves the caret.
                val (_, place) = screen.read { caret() }
                Log.i(ImeTestScreen.TAG, "caret: $kind, after the tap: keyboard from $keyboard, caret from ${place.first} to ${place.second}")
                val length = screen.read { field.length() }
                screen.shell("input text 7")
                screen.waitFor("the key arrives") { field.length() == length + 1 }
            }
            fun isAbove() = caret().second.let { (top, bottom) -> top >= 0 && bottom <= keyboard }
            val above = screen.comes(3000) { isAbove() }
            SystemClock.sleep(500)
            val (number, place) = screen.read { caret() }
            val found = "$kind, host ScrollView $inHostScroll: tap at $tapped, keyboard from $keyboard, " +
                "caret on line $number from ${place.first} to ${place.second}, field scroll ${screen.read { field.scrollY }}"
            Log.i(ImeTestScreen.TAG, "caret: $found")
            assertTrue("the keyboard has to cover the place of the tap: $found", tapped > keyboard)
            assertTrue("the caret has to be on the tapped line: $found", number == lines - 1)
            assertTrue("the caret line has to end above the keyboard and stay there: $found", above && screen.read { isAbove() })
        } finally {
            screen.close()
        }
    }

    private companion object {
        const val LINES = "many lines"
        const val ONE_LINE = "one line"
        const val HIGH = "a high field"
        val FIELDS = listOf(LINES, ONE_LINE)
    }
}
