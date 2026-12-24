package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.text.MeasuredText
import android.text.TextPaint
import java.io.File
import kotlin.math.abs
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Lines are broken at 64 times the size on the screen, where one pixel of the layout is the core's step of 1/64 device
 * pixel (#514). The letters are still drawn at their own size.
 *
 * API 28 has Android 9's Java code and resources only. Robolectric has one native text library for every level below 35,
 * so `WordInItsOwnBoxDeviceTest` shows how Android 9 rounds the width of a letter.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLayoutSizeTest {
    /** Keeps the size on the screen of every text that is drawn through it, and the size of its paint. */
    private class SizesCanvas(bitmap: Bitmap) : Canvas(bitmap) {
        val sizes = ArrayList<Float>()

        private fun note(paint: Paint) {
            val matrix = FloatArray(9)
            @Suppress("DEPRECATION")
            this.matrix.getValues(matrix)
            sizes += matrix[Matrix.MSCALE_X] * paint.textSize
        }

        override fun drawText(text: CharSequence, start: Int, end: Int, x: Float, y: Float, paint: Paint) {
            note(paint)
            super.drawText(text, start, end, x, y, paint)
        }

        override fun drawText(text: String, start: Int, end: Int, x: Float, y: Float, paint: Paint) {
            note(paint)
            super.drawText(text, start, end, x, y, paint)
        }

        override fun drawTextRun(
            text: CharArray, index: Int, count: Int, contextIndex: Int, contextCount: Int, x: Float, y: Float,
            isRtl: Boolean, paint: Paint,
        ) {
            note(paint)
            super.drawTextRun(text, index, count, contextIndex, contextCount, x, y, isRtl, paint)
        }

        override fun drawTextRun(
            text: CharSequence, start: Int, end: Int, contextStart: Int, contextEnd: Int, x: Float, y: Float,
            isRtl: Boolean, paint: Paint,
        ) {
            note(paint)
            super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
        }
    }

    /** Where each line that a view draws itself starts. */
    private class StartsCanvas(bitmap: Bitmap) : Canvas(bitmap) {
        val starts = ArrayList<Float>()

        override fun drawText(text: String, x: Float, y: Float, paint: Paint) {
            starts += x
            super.drawText(text, x, y, paint)
        }

        override fun drawTextRun(
            text: MeasuredText, start: Int, end: Int, contextStart: Int, contextEnd: Int, x: Float, y: Float,
            isRtl: Boolean, paint: Paint,
        ) {
            starts += x
            super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
        }
    }

    private class Sample(val name: String, val text: String, val typeface: Typeface, val letterSpacing: Float = 0f)

    private val latin = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf")
    private val hebrew = repositoryFile("tests/e2e/parity5/fonts/BakeParityHebrew-Regular.ttf")
    private val korean = repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf")
    private val variable = repositoryFile("packages/core/fonts/Geist-Variable.ttf")

    @Before
    fun parityFont() = useFont(latin)

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun useFont(file: File) {
        BakeTypefaceCache.registerFont(file.name, file)
        BakeTypefaceCache.setDefaultFamily(file.name)
    }

    private fun widthOf(packed: Long) = Float.fromBits((packed ushr 32).toInt())

    private fun linesOf(packed: Long, one: Long) = (Float.fromBits(packed.toInt()) / Float.fromBits(one.toInt())).roundToInt()

    @Test
    fun aWordInABoxOfItsOwnWidthStaysWhole() = assertEquals("", WordsInTheirOwnBox.cut())

    /**
     * The texts of #520 and their widths in Chromium 159.0.8154.6 with the same font file. Android's widths at the real
     * size, on a Pixel 9 with API 35, equal two of these eight.
     */
    @Test
    fun aTextIsAsWideAsInChromium() {
        val controls = "Controls"
        val header = "One .tsrx app on web, macOS and iOS"
        val measurer = BakeTextMeasurer(1f)
        val wrong = listOf(
            Triple(controls, 24f, 95.109375f), Triple(controls, 28f, 110.96875f),
            Triple(controls, 31.5f, 124.84375f), Triple(controls, 36.75f, 145.640625f),
            Triple(header, 24f, 417.8125f), Triple(header, 28f, 487.453125f),
            Triple(header, 31.5f, 548.375f), Triple(header, 36.75f, 639.78125f),
        ).mapNotNull { (text, sizePx, chromium) ->
            val width = widthOf(measurer.measure(text, sizePx, 400, 0, -1f))
            if (width == chromium) null else "$text at $sizePx px: $width px, Chromium $chromium px"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** The letters end at the edge of the box, although the box has the width of the layout size. */
    @Test
    fun aRightAlignedLabelOf30LettersEndsAtItsEdge() {
        val text = "The quick brown fox jumps over"
        val sizePx = 31.5f
        val view = BakeText(RuntimeEnvironment.getApplication())
        val width = widthOf(BakeTextMeasurer(view.density).measure(text, sizePx / view.density, 400, 0, -1f)) * view.density
        val frame = width.toInt() + 1
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = sizePx, weight = 400, maxLines = 0, textAlign = 2,
            insetRightPx = frame - width,
        )
        view.applyFrame(0, 0, frame, 100)
        val bitmap = Bitmap.createBitmap(frame, 100, Bitmap.Config.ARGB_8888)
        val canvas = StartsCanvas(bitmap)
        view.drawBakeText(canvas)
        assertTrue("SETUP: one line", view.canUseDirectSingleLine)
        val drawn = view.paint.getRunAdvance(text, 0, text.length, 0, text.length, false, text.length)
        println("box $width px, letters $drawn px, from ${canvas.starts}")
        // On `main` the box is the drawn width rounded up to 1/64 px, and the letters end there too.
        assertEquals("the right edge of the letters", width, canvas.starts.single() + drawn, 1f / 64f)
    }

    private fun exactPaint(face: Typeface, spacing: Float = 0f) = TextPaint().apply {
        placeLettersExactly()
        typeface = face
        letterSpacing = spacing
    }

    /**
     * A text at its own size is narrower than at the layout size, by up to the bound of [WidthAtTheLayoutSize]: 0.19 px
     * for 30 letters at 13.3 px. That is more than the step of the core, 1/64 px, and the reason why one text must not
     * be measured at both sizes.
     */
    @Test
    fun theWidthAtTheLayoutSizeIsWithinAndroidsRoundingOfTheRealOne() {
        val scale = BakeTextLineBreaker.LAYOUT_SCALE.toFloat()
        assertEquals("Latin", "", WidthAtTheLayoutSize.latin(exactPaint(Typeface.createFromFile(latin)), scale))
        val koreanPaint = exactPaint(Typeface.createFromFile(korean))
        assertEquals("Korean", "", WidthAtTheLayoutSize.korean(koreanPaint, scale))
        assertEquals("a wrong layout size", "", WidthAtTheLayoutSize.wrongSizeNotRejected(exactPaint(Typeface.createFromFile(latin)), scale))
        // The control: without the part for the size the bound is too low.
        val text = WidthAtTheLayoutSize.korean(80)
        val apart = WidthAtTheLayoutSize.width(koreanPaint, text, 13.3f, scale) - WidthAtTheLayoutSize.width(koreanPaint, text, 13.3f, 1f)
        assertTrue("SETUP: 80 syllables at 13.3 px lose $apart px, more than 80/256 px", apart > 80 / 256f)
    }

    /** Fonts whose kerned pairs are not counted here. A line has fewer pairs than letters. */
    @Test
    fun otherFontsAreWithinAndroidsRoundingToo() {
        val samples = listOf(
            Sample("one emoji", "\uD83D\uDE00", Typeface.DEFAULT),
            Sample("letter-spacing", "The quick brown fox jumps over", Typeface.createFromFile(latin), 0.05f),
            Sample(
                "variable, bold", "The quick brown fox jumps over",
                Typeface.Builder(variable).setFontVariationSettings("'wght' 700").build(),
            ),
        )
        val wrong = samples.flatMap { sample ->
            val paint = exactPaint(sample.typeface, sample.letterSpacing)
            val letters = sample.text.codePointCount(0, sample.text.length)
            listOf(120f, 300f).mapNotNull { size ->
                val real = WidthAtTheLayoutSize.width(paint, sample.text, size, 1f)
                val layout = WidthAtTheLayoutSize.width(paint, sample.text, size, BakeTextLineBreaker.LAYOUT_SCALE.toFloat())
                assertTrue("SETUP: ${sample.name} at $size px is $real px wide", real > size / 2)
                // Both sizes are multiples of 1/64 px, so the width in em does not count.
                val bound = WidthAtTheLayoutSize.bound(letters, letters - 1, 0.0, size)
                if (abs(layout - real) < bound) null else "${sample.name} at $size px: $real px, layout size $layout px, bound $bound"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /** Right-to-left and justified lines are drawn by the layout itself, which is 64 times as large. */
    @Test
    fun everyLetterIsDrawnAtItsOwnSize() {
        val shalom = "\u05e9\u05dc\u05d5\u05dd"
        for ((name, font, direction, align) in listOf(
            listOf("right to left", hebrew, 1, 0),
            listOf("right to left, justified", hebrew, 1, 3),
            listOf("justified", latin, 0, 3),
            listOf("left to right", latin, 0, 0),
        )) {
            useFont(font as File)
            for (sizeDp in listOf(16f, 40f)) {
                val sizePx = sizeDp * 3f
                val view = BakeText(RuntimeEnvironment.getApplication())
                view.applyText(
                    str = List(9) { if (font == hebrew) shalom else "word" }.joinToString(" "), argb = Color.BLACK,
                    fontSizePx = sizePx, weight = 400, maxLines = 0, textAlign = align as Int, direction = direction as Int,
                )
                view.applyFrame(0, 0, (sizePx * 9).toInt(), (sizePx * 8).toInt())
                val canvas = SizesCanvas(Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888))
                view.drawBakeText(canvas)
                val lines = checkNotNull(view.staticLayout).lineCount
                assertTrue("SETUP: $name, $sizeDp dp, $lines lines, ${canvas.sizes.size} texts", lines > 1 && canvas.sizes.size >= lines)
                for (size in canvas.sizes) assertEquals("$name, $sizeDp dp", sizePx, size, sizePx / 10_000f)
                assertEquals("the paint has its size again", sizePx, view.paint.textSize, 0f)
            }
        }
    }

    private fun lines(text: String, widthUnits: Int, whole: Boolean): Int {
        val paint = TextPaint().apply {
            placeLettersExactly()
            typeface = Typeface.createFromFile(latin)
            textSize = 300f
        }
        return BakeTextLineBreaker.breakLines(text, paint, widthUnits, whole).lineCount
    }

    @Test
    fun aBoxAsWideAsTheWidestLayoutOrWithoutALimitKeepsATextOnOneLine() {
        val widest = BakeTextLineBreaker.MAX_LAYOUT_PX
        assertEquals("one pixel of the layout is one step of the core", 262_144f * 64f, widest.toFloat(), 0f)
        for (units in listOf(widest, BakeTextLineBreaker.widthUnits(1e9))) {
            assertEquals("a box of $units steps", 1, lines("some words", units, whole = false))
        }
    }

    /** The limit: only a text wider than 262,144 px in a box that is wider too, and narrower than the text, sees it. */
    @Test
    fun aTextLongerThanTheWidestLayoutStaysOnOneLineWhenItFits() {
        val long = "words ".repeat(400)
        val measurer = BakeTextMeasurer(1f)
        val natural = measurer.measure(long, 300f, 400, 0, -1f)
        assertTrue("SETUP: ${widthOf(natural)} px", widthOf(natural) > 262_144f)
        assertEquals("a box that is wide enough", 1, linesOf(measurer.measure(long, 300f, 400, 0, 1_000_000f), natural))
        assertEquals("drawn whole", 1, lines(long, 64, whole = true))
        assertTrue("LIMIT: broken at the widest layout", lines(long, BakeTextLineBreaker.widthUnits(1e9), whole = false) > 1)
    }

    /** As on `main`. Chromium breaks a text that is 1/64 px too wide. */
    @Test
    fun aTextUpToTheSlackWiderThanItsBoxStaysOnOneLine() {
        val measurer = BakeTextMeasurer(2f)
        val text = "some words"
        val natural = measurer.measure(text, 16f, 400, 0, -1f)
        val units = (widthOf(natural) * 2f * 64f).roundToInt()
        fun lines(narrower: Int) = linesOf(measurer.measure(text, 16f, 400, 0, (units - narrower) / 128f), natural)
        // 0.05 dp are 6.4 steps on a screen of 2 device pixels per dp.
        assertEquals("6 steps too narrow", 1, lines(6))
        assertEquals("7 steps too narrow", 2, lines(7))
    }
}
