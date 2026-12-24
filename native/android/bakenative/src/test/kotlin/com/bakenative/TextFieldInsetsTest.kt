package com.bakenative

import android.graphics.Typeface
import android.view.Gravity
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

/**
 * `bake-core` sends `<input>` and `<textarea>` their CSS text style and content-box insets
 * (border + padding) through `setText` (empty string; the value stays in `setControl`).
 * `BakeTextInput` / `BakeTextArea` must apply those insets as view padding and apply font size,
 * weight, color, and alignment so the text and caret sit inside the CSS content box.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TextFieldInsetsTest {
    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", font)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() {
        BakeTypefaceCache.setDefaultFamily(null)
    }

    @Test
    fun transparentEntryNeverPaintsAnotherCaretOverCustomSlots() {
        val field = BakeTextInput(RuntimeEnvironment.getApplication())
        fun color(argb: Int) = field.applyTextStyle(argb, 16f, 400, false, 0, 0f, 0f, 0f, 0f)
        color(0)
        assertEquals(0, field.currentTextColor)
        assertEquals(false, field.isCursorVisible)
        field.applyPayload("""{"readOnly":true}""")
        color(0xff112233.toInt())
        assertEquals(false, field.isCursorVisible)
        field.applyPayload("""{"readOnly":false}""")
        assertEquals(true, field.isCursorVisible)
    }

    @Test
    fun textInputAppliesContentBoxInsetsAndFontMetaFromSetText() {
        val ctx = RuntimeEnvironment.getApplication()
        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val input = BakeTextInput(ctx, multiline = false)
        host.setText(
            view = input,
            utf8 = "",
            argb = 0xFF112233.toInt(),
            fontSizeDp = 15f,
            weight = 600,
            maxLines = 1,
            textAlign = 1,
            insetTopDp = 6f,
            insetRightDp = 10f,
            insetBottomDp = 6f,
            insetLeftDp = 12f,
        )

        assertEquals(12, input.paddingLeft)
        assertEquals(6, input.paddingTop)
        assertEquals(10, input.paddingRight)
        assertEquals(6, input.paddingBottom)
        assertEquals(15f, input.textSize, 0.01f)
        assertEquals(0xFF112233.toInt(), input.currentTextColor)
        assertEquals(Gravity.CENTER_VERTICAL or Gravity.CENTER_HORIZONTAL, input.gravity)
    }

    /** The lines of a `<textarea>` are its CSS line-height apart. `normal` (0) keeps the font's own. */
    @Test
    fun textAreaDrawsItsLinesAtItsLineHeight() {
        val ctx = RuntimeEnvironment.getApplication()
        val host = BakeViewHost(
            context = ctx,
            onDispatchEvent = { _, _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
        )
        val area = BakeTextInput(ctx, multiline = true)
        fun lineHeight(css: Float): Int {
            host.setText(
                view = area, utf8 = "", argb = 0xFF112233.toInt(), fontSizeDp = 12f, weight = 400,
                maxLines = 0, textAlign = 0, lineHeightDp = css,
            )
            return area.lineHeight
        }
        val own = lineHeight(0f)
        assertEquals(19, lineHeight(19f))
        assertEquals(32, lineHeight(32f))
        assertEquals("back to normal", own, lineHeight(0f))
    }

    /** The space that the line-height adds is half above and half below the text, inside the insets of the core. */
    @Test
    fun textAreaHasItsTextInTheMiddleOfItsLine() {
        val area = BakeTextInput(RuntimeEnvironment.getApplication(), multiline = true)
        fun place(lineHeight: Float) = area.applyTextStyle(
            0xFF112233.toInt(), 12f, 400, false, 0, 6f, 10f, 6f, 12f, lineHeight,
        )
        place(0f)
        assertEquals(listOf(6, 6), listOf(area.paddingTop, area.paddingBottom))
        val text = area.lineHeight
        place(text + 5f)
        assertEquals(listOf(6 + 2, 6 + 3), listOf(area.paddingTop, area.paddingBottom))
        place(text - 4f)
        assertEquals(listOf(6 - 2, 6 - 2), listOf(area.paddingTop, area.paddingBottom))

        // One line stands in the middle of its field by itself.
        place(text + 5f)
        area.applyEditMode(multiline = false, readOnly = false)
        assertEquals(listOf(6, 6), listOf(area.paddingTop, area.paddingBottom))
        area.applyEditMode(multiline = true, readOnly = false)
        assertEquals(listOf(6 + 2, 6 + 3), listOf(area.paddingTop, area.paddingBottom))
    }
}
