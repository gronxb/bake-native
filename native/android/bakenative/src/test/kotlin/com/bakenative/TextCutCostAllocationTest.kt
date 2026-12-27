package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.TextPaint
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What the first draw of a title costs that is one line and is cut at a letter. A list row pays it for each new title.
 * The numbers are printed, to compare two commits.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextCutCostAllocationTest {
    @get:Rule val core = CoreFontAnswers()

    /** Counts the questions about the width of a part of the text, and the letters in those parts. */
    private class CountingPaint(from: TextPaint) : TextPaint(from) {
        init {
            // `Paint(from)` has it only as native state.
            typeface = from.typeface
        }

        var questions = 0
        var letters = 0

        private fun note(count: Int) {
            questions += 1
            letters += count
        }

        override fun getRunAdvance(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, isRtl: Boolean, offset: Int,
        ): Float {
            note(end - start)
            return super.getRunAdvance(text, start, end, contextStart, contextEnd, isRtl, offset)
        }

        override fun getOffsetForAdvance(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, isRtl: Boolean, advance: Float,
        ): Int {
            note(end - start)
            return super.getOffsetForAdvance(text, start, end, contextStart, contextEnd, isRtl, advance)
        }
    }

    private class Cost(val layouts: Int, val layoutLetters: Int, val questions: Int, val letters: Int, val shown: String) {
        override fun toString() =
            "$layouts layouts of $layoutLetters letters, $questions widths of $letters letters, shown \"$shown\""
    }

    private val canvas = Canvas(Bitmap.createBitmap(400, 24, Bitmap.Config.ARGB_8888))

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun view(width: Int) = BakeText(RuntimeEnvironment.getApplication()).apply {
        title("Title")
        applyFrame(0, 0, width, 24)
    }

    private fun BakeText.title(text: String) = applyText(
        str = text, argb = Color.BLACK, fontSizePx = 16f, weight = 400, maxLines = 1, textAlign = 0,
        textOverflow = CUT, lineHeightPx = 24f,
    )

    private fun cost(text: String, width: Int): Cost {
        val view = view(width)
        val paint = CountingPaint(view.paint)
        BakeText::class.java.getDeclaredField("paint").apply { isAccessible = true }.set(view, paint)
        view.title(text)
        ShadowCountedLayouts.built = 0
        ShadowCountedLayouts.letters = 0
        ShadowCountedWidths.asked = 0
        ShadowCountedWidths.letters = 0
        paint.questions = 0
        paint.letters = 0
        view.drawBakeText(canvas)
        val cost = Cost(
            ShadowCountedLayouts.built, ShadowCountedLayouts.letters, paint.questions + ShadowCountedWidths.asked,
            paint.letters + ShadowCountedWidths.letters, view.staticLayout?.text.toString(),
        )
        assertTrue("SETUP: cut, $cost", cost.shown.endsWith("\u2026"))
        assertTrue("SETUP: the counters see a layout and a width, $cost", cost.layouts > 0 && cost.questions > 0)
        view.drawBakeText(canvas)
        view.title(text)
        view.drawBakeText(canvas)
        assertEquals("an unchanged title builds no layout", cost.layouts, ShadowCountedLayouts.built)
        assertEquals("an unchanged title asks for no width", cost.questions, paint.questions + ShadowCountedWidths.asked)
        return cost
    }

    /** Only the letters near the cut matter, so a longer text has no more parts to measure. */
    @Test
    @Config(shadows = [ShadowCountedLayouts::class, ShadowCountedWidths::class])
    fun aLongerTextAsksForNoMoreWidths() {
        val costs = listOf(40, 120, 300).map { width ->
            val short = cost(TITLE, width)
            val long = cost(TITLE + " and more".repeat(64), width)
            println("first draw at $width px, ${TITLE.length} letters: $short")
            println("first draw at $width px, ${TITLE.length + 9 * 64} letters: $long")
            Triple(width, short, long)
        }
        for ((width, short, long) in costs) {
            assertEquals("$width px: the same letters are shown", short.shown, long.shown)
            assertTrue("$width px, widths asked for: $short; longer: $long", long.questions <= short.questions)
        }
    }

    /**
     * The hundred titles of the device test, for the comparison of two commits. The whole text is measured once and gives the
     * guess once. Then one part fits, and one letter more does not. The letters that are left are one layout.
     */
    @Test
    @Config(shadows = [ShadowCountedLayouts::class, ShadowCountedWidths::class])
    fun aCutTitleAsksForFourWidthsAndOneLayout() {
        val all = listOf(40, 120, 300).map { width ->
            val costs = List(100) { cost("Title 0-$it of the product list that is far too long for its row", width) }
            println(
                "100 titles at $width px: ${costs.sumOf { it.layouts }} layouts of ${costs.sumOf { it.layoutLetters }} letters, " +
                    "${costs.sumOf { it.questions }} widths of ${costs.sumOf { it.letters }} letters",
            )
            width to costs
        }
        for ((width, costs) in all) for (cost in costs) {
            assertTrue("$width px: $cost", cost.layouts == 1 && cost.questions <= 4)
        }
    }

    /** No limit here: the numbers of two commits are compared. */
    @Test
    fun theBytesOfAFirstDraw() {
        val bean = allocationCounter()
        for (width in listOf(40, 120, 300)) {
            val view = view(width)
            val titles = List(200) { "Row $it $TITLE" }
            fun draw() {
                var i = 0
                while (i < titles.size) {
                    view.title(titles[i])
                    view.drawBakeText(canvas)
                    i++
                }
            }
            repeat(10) { draw() }
            var lowest = Long.MAX_VALUE
            repeat(5) {
                val before = bean.currentThreadAllocatedBytes
                draw()
                lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
            }
            assertTrue("SETUP: cut", view.staticLayout?.text.toString().endsWith("\u2026"))
            println("first draw at $width px: ${lowest / titles.size} B")
        }
    }

    private companion object {
        /** "\u2026", cut at a letter. The code before it takes the same number as an ordinary "\u2026". */
        const val CUT = 1 or 4
        const val TITLE = "Title 12-34 of the product list that is far too long for its row"
    }
}
