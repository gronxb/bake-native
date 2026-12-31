package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.TextPaint
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val SIZE = 40f

/** `font-family: A, B` on Android: which font draws each part of a text, and when the list is made again. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeFontListTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = TemporaryFolder()

    // A registered family keeps its place in the process, so every test has names of its own.
    private val turn = "${javaClass.simpleName} ${turns++}"
    private val latin = "Latin $turn"
    private val korean = "Korean $turn"
    // A copy, like the Korean font: it is gone after the test.
    private val latinFile by lazy {
        repositoryFile("native/rust/crates/bake-text/corpus/fonts/face/BakeFace-Regular.ttf").copyTo(folder.root.resolve("latin.ttf"))
    }
    private val koreanFile by lazy { smallKoreanFont(folder.newFile("korean.ttf")) }

    private fun rule(family: String, file: File, ranges: List<IntRange> = emptyList()) = BakeFontFaceRule(
        family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
        unicodeRanges = ranges, file = file, assetPath = null, assets = null, isVariable = false,
    )

    private fun resolve(families: List<String>, text: String) =
        BakeFontRegistry.resolve(families, 400, false, FONT_SYNTHESIS_ALL, text)

    private fun parts(families: List<String>, text: String) =
        resolve(families, text)?.runs?.map { text.substring(it.start, it.end) }

    /** `Paint.measureText` rounds up to a whole pixel, so three parts of a line would add up to too much. */
    private fun width(typeface: Typeface, text: String) =
        Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
            .apply { textSize = SIZE; this.typeface = typeface }
            .getRunAdvance(text, 0, text.length, 0, text.length, false, text.length)

    @Before
    fun openBundle() {
        // Robolectric on API 34 needs the system fonts initialized before the first FontFamily.Builder.
        checkNotNull(Typeface.DEFAULT)
        BakeFontRegistry.replaceManifestFontFaces(listOf(rule(latin, latinFile), rule(korean, koreanFile)))
    }

    @After
    fun closeBundle() {
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
    }

    @Test
    fun aTextInTheFirstFontIsNotSplit() {
        val families = listOf(latin, korean)
        val first = resolve(families, "HI")!!
        assertNull(first.runs)
        assertSame("the same answer for each such text", first, resolve(families, "HI HI"))
        assertSame("also with equal names in another list", first, resolve(listOf(latin, korean), "I"))
        assertEquals("the core is asked once for a style", 1, core.questions)
    }

    @Test
    fun eachCharacterTakesTheFirstFontThatHasIt() {
        val text = "HI 국규 I"
        assertEquals(listOf("HI ", "국규", " I"), parts(listOf(latin, korean), text))
        val runs = resolve(listOf(latin, korean), text)!!.runs!!
        assertEquals(width(Typeface.createFromFile(koreanFile), "국"), width(runs[1].typeface, "국"), 0.01f)
        assertSame("the first font gives the line its height", runs[0].typeface, resolve(listOf(latin, korean), text)!!.primaryTypeface)
    }

    @Test
    fun aTextWhollyInTheSecondFontIsOnePart() {
        val font = resolve(listOf(latin, korean), "국규")!!
        assertEquals(listOf("국규"), font.runs!!.map { "국규".substring(it.start, it.end) })
        assertSame(resolve(listOf(latin, korean), "I")!!.primaryTypeface, font.primaryTypeface)
    }

    @Test
    fun aMarkAndALineEndStayWithTheCharacterBefore() {
        assertEquals(listOf("국\u0301\n", "HI"), parts(listOf(latin, korean), "국\u0301\nHI"))
        assertEquals(listOf("H", "국\u200d규"), parts(listOf(latin, korean), "H국\u200d규"))
    }

    /** Android then looks for it in the system's fonts. */
    @Test
    fun aCharacterThatNoFontHasStaysInTheFirstFont() {
        assertNull(resolve(listOf(latin, korean), "I \u16a0")!!.runs)
    }

    @Test
    fun aFamilyWithoutAFontIsLeftOut() {
        assertEquals(listOf("I ", "국"), parts(listOf("Nowhere", latin, "Not here", korean), "I 국"))
        assertNull("only unknown names: the app's default font", resolve(listOf("Nowhere"), "I 국"))
    }

    @Test
    fun aFontThatIsRegisteredLaterIsUsed() {
        val late = "Late $turn"
        BakeTypefaceCache.setDefaultFamily(late)
        assertNull("SETUP: the late font is not known yet", resolve(listOf(latin, late), "I 국")!!.runs)
        BakeTypefaceCache.registerFont(late, koreanFile)
        assertEquals(listOf("I ", "국"), parts(listOf(latin, late), "I 국"))
    }

    /** The app calls `registerFont`, and no `@font-face` rule has the name (#1009). */
    @Test
    fun aFontThatIsOnlyRegisteredIsFoundByItsName() {
        val own = "Own $turn"
        BakeTypefaceCache.registerFont(own, koreanFile)
        for (name in listOf(own, own.uppercase())) {
            val runs = resolve(listOf(latin, name), "I 국")!!.runs
            assertEquals(name, listOf("I ", "국"), runs?.map { "I 국".substring(it.start, it.end) })
            assertEquals(width(Typeface.createFromFile(koreanFile), "국"), width(runs!![1].typeface, "국"), 0.01f)
        }
        assertEquals("and as the first name", width(Typeface.createFromFile(koreanFile), "국"),
            width(resolve(listOf(own, latin), "국")!!.primaryTypeface, "국"), 0.01f)
    }

    /** A bundle's own fonts are registered too, but a page finds only the names that its own bundle declares. */
    @Test
    fun aFontOfAnotherBundleIsNotFoundByItsName() {
        val other = "Other $turn"
        BakeTypefaceCache.registerFont(other, koreanFile, byApp = false)
        assertNull(resolve(listOf(other), "국"))
        BakeTypefaceCache.registerFont(other, koreanFile)
        assertNotNull("the app registers the same file", resolve(listOf(other), "국"))
    }

    /** CSS Fonts 4, "font matching": an `@font-face` rule hides an installed family of the same name. */
    @Test
    fun aDeclaredFontIsTakenBeforeARegisteredOneOfTheSameName() {
        BakeTypefaceCache.registerFont(latin, koreanFile)
        assertEquals(listOf("I ", "국"), parts(listOf(latin, korean), "I 국"))
        assertEquals(width(Typeface.createFromFile(latinFile), "I"), width(resolve(listOf(latin), "I")!!.primaryTypeface, "I"), 0.01f)
    }

    @Test
    fun anotherDefaultFontIsUsed() {
        val own = "Own $turn"
        BakeTypefaceCache.registerFont(own, koreanFile)
        assertNotNull("SETUP: it is not the default font", resolve(listOf(own), "국"))
        BakeTypefaceCache.setDefaultFamily(own)
        assertNull("the default font draws it", resolve(listOf(own), "국"))
        assertEquals(listOf("I ", "국"), parts(listOf(latin, own), "I 국"))
        BakeTypefaceCache.setDefaultFamily(null)
        assertNotNull(resolve(listOf(own), "국"))
    }

    /** Names are compared without their case, but a font keeps the name it was given. */
    @Test
    fun aFontIsReportedWithTheCaseOfItsName() {
        val own = "Own $turn"
        BakeTypefaceCache.registerFont(own, latinFile)
        assertEquals("a registered font", own, resolve(listOf(own, korean), "I 국")!!.family)
        BakeTypefaceCache.setDefaultFamily(own)
        for (name in listOf(own, own.uppercase())) {
            assertEquals("the default font", own, resolve(listOf(name, korean), "I 국")!!.family)
        }
        BakeTypefaceCache.setDefaultFamily(latin)
        BakeTypefaceCache.registerFont(latin, latinFile, byApp = false)
        assertEquals("a declared font that is the default one", latin, resolve(listOf(latin, korean), "I 국")!!.family)
    }

    /** The core sends every text again after a new font. The values are equal, but not what they are drawn with. */
    @Test
    fun aTextOnScreenTakesAFontThatCameLater() {
        val late = "Late text $turn"
        val view = BakeText(Robolectric.buildActivity(Activity::class.java).setup().get())
        fun apply() = view.applyText("I 국", Color.BLACK, SIZE, 400, 0, 0)
        apply()
        view.applyTextExtras("$latin, $late", FONT_SYNTHESIS_ALL, "")
        view.layout(0, 0, 200, 100)
        view.drawBakeText(Canvas(Bitmap.createBitmap(200, 100, Bitmap.Config.ARGB_8888)))
        assertNull("SETUP: one font", view.resolvedRuns)
        BakeTypefaceCache.registerFont(late, koreanFile)
        shadowOf(view).clearWasInvalidated()
        apply()
        assertEquals(2, view.resolvedRuns?.size)
        assertTrue("it is drawn again", shadowOf(view).wasInvalidated())
        shadowOf(view).clearWasInvalidated()
        apply()
        assertFalse("and only once", shadowOf(view).wasInvalidated())
    }

    @Test
    fun theDefaultFontFirstInTheList() {
        BakeTypefaceCache.registerFont(latin, latinFile)
        BakeTypefaceCache.setDefaultFamily(latin)
        assertNull("wholly in the default font", resolve(listOf(latin, korean), "HI"))
        assertEquals(listOf("HI ", "국"), parts(listOf(latin, korean), "HI 국"))
    }

    /** Hangul, Latin and digits: the core's widths, a line's width and its pixels come from the same fonts. */
    @Test
    fun aLineIsMeasuredAndDrawnWithTheSameFonts() {
        val text = "HI 국규 12"
        val runs = resolve(listOf(latin, korean), text)!!.runs!!
        val expected = runs.map { width(it.typeface, text.substring(it.start, it.end)) }
        val measurer = BakeTextMeasurer(1f)
        val advances = measurer.runAdvances("$latin, $korean", text, SIZE, 400, false, false, 0).take(text.length)
        assertEquals(expected.sum(), advances.sum(), 0.1f)
        val line = measurer.measureStyled("$latin, $korean", text, SIZE, 400, false, 0, -1f, FONT_SYNTHESIS_ALL)
        assertEquals(expected.sum(), Float.fromBits((line ushr 32).toInt()), 0.1f)

        val alone = Bitmap.createBitmap(600, 100, Bitmap.Config.ARGB_8888)
        val view = view(text, 600)
        val drawn = Bitmap.createBitmap(600, 100, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(drawn))
        val fm = view.paint.fontMetrics
        val baseline = drawnBaseline(view, fm)
        var x = 0f
        runs.forEachIndexed { i, run ->
            val paint = TextPaint(view.paint).apply { typeface = run.typeface }
            Canvas(alone).drawText(text, run.start, run.end, x, baseline, paint)
            x += expected[i]
        }
        assertEquals("columns with ink", ink(alone), ink(drawn))
    }

    @Test
    fun aLineBreakInsideSuchATextIsTheSameWhenMeasuredAndDrawn() {
        val text = "HI 국규 12 국규 HI 국 34"
        val measurer = BakeTextMeasurer(1f)
        val natural = measurer.lineMetricsStyled("$latin, $korean", SIZE, 400, false, FONT_SYNTHESIS_ALL)!![2]
        for (width in listOf(90, 120, 160, 220)) {
            val size = measurer.measureStyled("$latin, $korean", text, SIZE, 400, false, 0, width.toFloat(), FONT_SYNTHESIS_ALL)
            val lines = (Float.fromBits(size.toInt()) / natural).toInt()
            assertEquals("lines at $width", lines, view(text, width).ensureLayout(width.toFloat()).lineCount)
        }
        assertTrue("SETUP: the text breaks", view(text, 90).ensureLayout(90f).lineCount > 1)
    }

    /** A `line-height` of half the font's own height moves the lines together and changes nothing else. */
    @Test
    fun aSmallLineHeightKeepsTheLinesAndTheThreeFullStopsOfTheFirstFont() {
        val text = "HI 국규 12 국규 HI 국 34 HI 국규"
        fun drawn(lineHeight: Float, maxLines: Int): Triple<Int, String, Int> {
            val view = view(text, 120, 600)
            // Room for the first line, which stands out of a small line box.
            view.insetTopPx = 50f
            view.lineHeightPx = lineHeight
            view.maxLines = maxLines
            // The first font has a space and no "…", so the core asks for three full stops.
            view.textOverflow = if (maxLines > 0) 2 else 0
            view.layoutDirty = true
            val layout = view.ensureLayout(120f)
            val bitmap = Bitmap.createBitmap(120, 600, Bitmap.Config.ARGB_8888)
            view.drawBakeText(Canvas(bitmap))
            val rows = (0 until 600).filter { y -> (0 until 120).any { x -> Color.alpha(bitmap.getPixel(x, y)) > 64 } }
            return Triple(layout.lineCount, layout.text.toString(), rows.last() - rows.first())
        }
        for (maxLines in listOf(0, 2)) {
            val small = drawn(20f, maxLines)
            val large = drawn(60f, maxLines)
            assertTrue("SETUP: several lines", small.first > 1)
            assertEquals("lines with a limit of $maxLines", large.first, small.first)
            assertEquals("text with a limit of $maxLines", large.second, small.second)
            assertEquals("each line is 40px higher up", 40 * (small.first - 1), large.third - small.third)
        }
        assertTrue("SETUP: the second one is cut", drawn(20f, 2).second.endsWith("..."))
    }

    private fun view(text: String, width: Int, height: Int = 100): BakeText {
        val view = BakeText(Robolectric.buildActivity(Activity::class.java).setup().get())
        view.applyText(text, Color.BLACK, SIZE, 400, 0, 0)
        view.applyTextExtras("$latin, $korean", FONT_SYNTHESIS_ALL, "")
        view.layout(0, 0, width, height)
        assertNotNull(view.resolvedRuns)
        return view
    }

    /**
     * The view is higher than its line and has no `line-height`. The first line box starts at the top of the content
     * box (CSS Inline 3, section 2) and is as high as the text, so nothing is above the ascent. `TextLineBoxTest` has
     * a number of Chromium for this rule: ink down to 43 px below the top of the box, at 2.625x.
     */
    private fun drawnBaseline(view: BakeText, fm: Paint.FontMetrics): Float {
        assertEquals("SETUP: line-height is normal", 0f, view.lineHeightPx, 0f)
        return kotlin.math.round(-fm.ascent)
    }

    /** The first and the last column with ink, and how many there are. */
    private fun ink(bitmap: Bitmap): List<Int> {
        val columns = (0 until bitmap.width).filter { x -> (0 until bitmap.height).any { y -> Color.alpha(bitmap.getPixel(x, y)) > 64 } }
        return listOf(columns.first(), columns.last(), columns.size)
    }

    private companion object {
        var turns = 0
    }
}
