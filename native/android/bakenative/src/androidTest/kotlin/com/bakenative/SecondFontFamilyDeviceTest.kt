package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.ByteBuffer
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val LATIN = "HI "
private const val KOREAN = "국규"
private const val SIZE = 80f

/**
 * `font-family: A, B`: each character takes the first family of the list that has it (CSS Fonts 4, "cluster matching").
 *
 * The Korean font of the repository comes from Noto Sans KR, as the system's own does, so both give a Korean character
 * the same width. The test makes copies with a larger em, whose characters are smaller. So the width of a character
 * tells which file it came from.
 */
class SecondFontFamilyDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val folder = File(instrumentation.targetContext.cacheDir, "second-family")
    private val measurer = BakeTextMeasurer(1f)

    // A family keeps its place in the process after its files are gone, so every test has names of its own.
    private val turn = turns++
    private val latin = "Latin $turn"
    private val korean = "Korean $turn"
    private val other = "Other $turn"
    private val latinFile by lazy { file("fonts/face/BakeFace-Regular.ttf", "latin", 2048) }
    private val koreanFile by lazy { file("fonts/BakeCorpusSans-Regular.ttf", "korean", 4096) }
    private val otherFile by lazy { file("fonts/BakeCorpusSans-Regular.ttf", "other", 3072) }

    /** A copy of the font whose em has [unitsPerEm] units. */
    private fun file(asset: String, name: String, unitsPerEm: Int): File {
        val bytes = instrumentation.context.assets.open(asset).use { it.readBytes() }
        val font = ByteBuffer.wrap(bytes)
        val head = (0 until font.getShort(4)).map { 12 + 16 * it }.first { String(bytes, it, 4) == "head" }
        font.putShort(font.getInt(head + 8) + 18, unitsPerEm.toShort())
        folder.mkdirs()
        return File(folder, "$name-$turn.ttf").apply { writeBytes(bytes) }
    }

    /** As a root does with the fonts in the manifest of its bundle, in that order. */
    private fun open(vararg fonts: Pair<String, File>) {
        for ((family, file) in fonts) BakeTypefaceCache.registerFont(family, file)
        BakeFontRegistry.replaceManifestFontFaces(
            fonts.map { (family, file) ->
                BakeFontFaceRule(
                    family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
                    unicodeRanges = emptyList(), file = file, assetPath = null, assets = null, isVariable = false,
                )
            },
        )
    }

    private fun width(typeface: Typeface, text: String) =
        Paint(Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply { textSize = SIZE; this.typeface = typeface }.measureText(text)

    private val sources by lazy {
        mapOf(
            "latin" to Typeface.createFromFile(latinFile),
            "korean" to Typeface.createFromFile(koreanFile),
            "other" to Typeface.createFromFile(otherFile),
            "system" to Typeface.DEFAULT,
        )
    }

    /** The file that a character of this width comes from. */
    private fun source(character: String, advance: Float, of: Set<String>): String =
        of.singleOrNull { abs(width(sources.getValue(it), character) - advance) < 1f } ?: "unknown ($advance px)"

    /** The height of what [families] draws of [text], right of [from]. */
    private fun inkHeight(families: String, text: String, from: Float): Int {
        var height = 0
        instrumentation.runOnMainSync {
            val view = BakeText(instrumentation.targetContext)
            view.applyText(text, Color.BLACK, SIZE, 400, 0, 0)
            view.applyTextExtras(families, FONT_SYNTHESIS_ALL, "")
            view.layout(0, 0, 800, 200)
            val bitmap = Bitmap.createBitmap(800, 400, Bitmap.Config.ARGB_8888)
            view.drawBakeText(Canvas(bitmap).apply { translate(0f, 100f) })
            val rows = (0 until 400).filter { y -> (from.toInt() until 800).any { x -> Color.alpha(bitmap.getPixel(x, y)) > 64 } }
            height = if (rows.isEmpty()) 0 else rows.last() - rows.first() + 1
        }
        return height
    }

    /** Measures and draws one line in both scripts. */
    private fun checkLine(families: String) {
        val text = LATIN + KOREAN
        val advances = measurer.runAdvances(families, text, SIZE, 400, false, false, 0).copyOf(text.length)
        val koreanSources = setOf("korean", "other", "system")
        val measured = KOREAN.indices.map { source(KOREAN[it].toString(), advances[LATIN.length + it], koreanSources) }
        assertEquals("the Latin letters are measured with", "latin", source("H", advances[0], setOf("latin", "korean", "other")))
        assertEquals("the Korean characters are measured with", listOf("korean", "korean"), measured)
        val alone = inkHeight(korean, KOREAN, 0f)
        val drawn = inkHeight(families, text, width(sources.getValue("latin"), LATIN))
        assertTrue("the Korean characters are drawn $drawn px high, their own font draws them $alone px high", abs(drawn - alone) <= 2)
    }

    @Before
    fun theFilesAreToldApart() {
        val widths = listOf("korean", "other", "system").map { width(sources.getValue(it), "국") }
        assertTrue("SETUP: $widths", widths.indices.all { a -> (0 until a).all { b -> abs(widths[a] - widths[b]) > 5f } })
    }

    @After
    fun reset() {
        folder.deleteRecursively()
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        // The first call drops the families whose files are gone.
        BakeTypefaceCache.setDefaultFamily("none $turn")
        BakeTypefaceCache.setDefaultFamily(null)
    }

    /** The control: the Korean font works, and its characters are drawn smaller than the system's. */
    @Test
    fun theKoreanFontAlone() {
        open(latin to latinFile, korean to koreanFile)
        val advance = measurer.runAdvances(korean, KOREAN, SIZE, 400, false, false, 0)[0]
        assertEquals("korean", source("국", advance, setOf("korean", "other", "system")))
        val own = inkHeight(korean, KOREAN, 0f)
        val system = inkHeight("sans-serif", KOREAN, 0f)
        assertTrue("own $own px, system $system px", own > 0 && system - own > 10)
    }

    @Test
    fun theKoreanFontNamedSecond() {
        open(latin to latinFile, korean to koreanFile)
        checkLine("$latin, $korean")
    }

    /** The other font comes first in the bundle and has the characters too, but the style does not name it. */
    @Test
    fun theKoreanFontNamedSecondAfterAnUnnamedOneInTheBundle() {
        open(other to otherFile, latin to latinFile, korean to koreanFile)
        checkLine("$latin, $korean")
    }

    @Test
    fun theKoreanFontNamedSecondIsTheDefaultFontOfTheApp() {
        BakeTypefaceCache.setDefaultFamily(korean)
        open(latin to latinFile, korean to koreanFile)
        checkLine("$latin, $korean")
    }

    private companion object {
        var turns = 0
    }
}
