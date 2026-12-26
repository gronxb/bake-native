package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.StaticLayout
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
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow

/** Counts the layouts that are built, and the letters in them. */
@Implements(StaticLayout.Builder::class)
class CountedLayouts {
    @RealObject private lateinit var real: StaticLayout.Builder

    @Implementation
    fun build(): StaticLayout =
        Shadow.directlyOn<StaticLayout, StaticLayout.Builder>(real, StaticLayout.Builder::class.java, "build").also {
            built += 1
            letters += it.text.length
        }

    companion object {
        var built = 0
        var letters = 0
    }
}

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
        CountedLayouts.built = 0
        CountedLayouts.letters = 0
        paint.questions = 0
        paint.letters = 0
        view.drawBakeText(canvas)
        val cost = Cost(
            CountedLayouts.built, CountedLayouts.letters, paint.questions, paint.letters, view.staticLayout?.text.toString(),
        )
        assertTrue("SETUP: cut, $cost", cost.shown.endsWith("\u2026"))
        assertTrue("SETUP: the counters see a layout and a width, $cost", cost.layouts > 0 && cost.questions > 0)
        view.drawBakeText(canvas)
        view.title(text)
        view.drawBakeText(canvas)
        assertEquals("an unchanged title builds no layout", cost.layouts, CountedLayouts.built)
        assertEquals("an unchanged title asks for no width", cost.questions, paint.questions)
        return cost
    }

    /** Only the letters near the cut matter, so a longer text has no more parts to measure. */
    @Test
    @Config(shadows = [CountedLayouts::class])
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

    /** The hundred titles of the device test, for the comparison of two commits. */
    @Test
    @Config(shadows = [CountedLayouts::class])
    fun theCostOfAHundredTitles() {
        for (width in listOf(40, 120, 300)) {
            val costs = List(100) { cost("Title 0-$it of the product list that is far too long for its row", width) }
            println(
                "100 titles at $width px: ${costs.sumOf { it.layouts }} layouts of ${costs.sumOf { it.layoutLetters }} letters, " +
                    "${costs.sumOf { it.questions }} widths of ${costs.sumOf { it.letters }} letters",
            )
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
