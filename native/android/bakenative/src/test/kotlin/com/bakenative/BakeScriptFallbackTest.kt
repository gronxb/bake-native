package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.text.TextPaint
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val SHALOM = "\u05e9\u05dc\u05d5\u05dd"
private const val SALAM = "\u0633\u0644\u0627\u0645"

/** Texts in several bundled fonts. Android 9 must give what Android 10 gives. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 29])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeScriptFallbackTest {
    private val fonts = "tests/e2e/parity5/fonts"
    private val sans = repoFont("$fonts/BakeParitySans-Regular.ttf")
    private val hebrew = repoFont("$fonts/BakeParityHebrew-Regular.ttf")
    private val arabic = repoFont("$fonts/BakeParityArabic-Regular.ttf")

    @Before
    fun register() {
        BakeTypefaceCache.registerFont("Test Sans", sans)
        BakeTypefaceCache.registerFont("Test Hebrew", hebrew)
        BakeTypefaceCache.registerFont("Test Arabic", arabic)
        BakeTypefaceCache.setDefaultFamily("Test Sans")
    }

    @After
    fun reset() = BakeTypefaceCache.setDefaultFamily(null)

    private fun split(text: String, vararg has: (Int) -> Boolean): List<Triple<String, Int, Int>> {
        val out = ArrayList<Triple<String, Int, Int>>()
        splitByFont(text, 0, text.length, has.size, { font, cp -> has[font](cp) }) { s, e, f -> out.add(Triple(text.substring(s, e), s, f)) }
        return out
    }

    @Test
    fun eachCharacterGoesToTheFirstFontThatHasIt() {
        val latin = { cp: Int -> cp < 0x80 }
        val hebrewOnly = { cp: Int -> cp in 0x590..0x5ff || cp == '.'.code }
        assertEquals(listOf(Triple("abc", 0, 0)), split("abc", latin, hebrewOnly))
        assertEquals(
            listOf(Triple("a ", 0, 0), Triple("$SHALOM.", 2, 1), Triple(" b", 7, 0)),
            split("a $SHALOM. b", latin, hebrewOnly),
        )
        // A mark that only the second font has: alone, or with its letter when that font has both.
        assertEquals(listOf(Triple("e", 0, 0), Triple("\u05b0", 1, 1)), split("e\u05b0", latin, hebrewOnly))
        val both = { cp: Int -> cp == 'e'.code || cp == 0x5b0 }
        assertEquals(listOf(Triple("x", 0, 0), Triple("e\u05b0", 1, 1)), split("xe\u05b0", latin, both))
        // A character without a font stays with the primary font.
        assertEquals(listOf(Triple("\ud83d\ude00", 0, 0)), split("\ud83d\ude00", latin, hebrewOnly))
        assertEquals(emptyList<Any>(), split("", latin, hebrewOnly))
    }

    /** Android 10 looks up each part of a joined emoji on its own (minikin, FontCollection::itemize). */
    @Test
    fun aJoinedEmojiIsSplitAsOnAndroid10() {
        val man = "\ud83d\udc68"
        val woman = "\ud83d\udc69"
        val none = { _: Int -> false }
        val manOnly = { cp: Int -> cp == 0x1f468 }
        val people = { cp: Int -> cp == 0x1f468 || cp == 0x1f469 }
        val pair = "$man\u200d$woman"
        assertEquals(listOf(Triple(pair, 0, 1)), split(pair, none, people))
        assertEquals(listOf(Triple("$man\u200d", 0, 0), Triple(woman, 3, 1)), split(pair, manOnly, people))
        // Signs in a joined emoji and skin tones stay with the font that has them.
        val doctor = "$man\ud83c\udffd\u200d\u2695\ufe0f"
        val emoji = { cp: Int -> cp == 0x1f468 || cp == 0x1f3fd || cp == 0x2695 }
        assertEquals(listOf(Triple(doctor, 0, 1)), split(doctor, { it == 0x2695 }, emoji))
    }

    /** The same through both systems: the width on Android 9 is the one a typeface of Android 10 gives. */
    @Test
    fun joinedEmojiHaveOneWidthOnBothVersions() {
        val text = "Hi \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67 $SHALOM"
        val advances = BakeTextMeasurer(2f).runAdvances("", text, 20f, 400, false, false, 0)
        // The joined emoji is one character on the screen.
        assertEquals(1, (3 until 11).count { advances[it] > 0f })
    }

    @Test
    fun aMixedTextIsMeasuredInTheFontsThatHaveItsCharacters() {
        val density = 2f
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
        paint.hinting = Paint.HINTING_OFF
        paint.textSize = 20f * density
        fun width(text: String, file: java.io.File): Float {
            paint.typeface = Typeface.createFromFile(file)
            return paint.getRunAdvance(text, 0, text.length, 0, text.length, false, text.length)
        }
        for ((text, expected) in listOf(
            SHALOM to width(SHALOM, hebrew),
            "Hi $SHALOM" to width("Hi ", sans) + width(SHALOM, hebrew),
            "$SALAM Hi $SHALOM" to width(SALAM, arabic) + width(" Hi ", sans) + width(SHALOM, hebrew),
        )) {
            val measured = Float.fromBits((BakeTextMeasurer(density).measure(text, 20f, 400, 1, -1f) ushr 32).toInt())
            assertEquals(text, expected / density, measured, 0.05f)
            val advances = BakeTextMeasurer(density).runAdvances("", text, 20f, 400, false, false, 0)
            assertEquals(text, expected / density, advances.sum(), 0.05f)
        }
    }

    @Test
    @Config(sdk = [28])
    fun aTextInTheMainFontHasNoRuns() {
        assertNull(BakeFontRegistry.resolveWithFallback(emptyList(), 400, false, FONT_SYNTHESIS_ALL, "Hello, world"))
        val shalom = BakeFontRegistry.resolveWithFallback(emptyList(), 400, false, FONT_SYNTHESIS_ALL, SHALOM)!!
        // The line keeps the height of the main font.
        assertEquals(BakeTypefaceCache.get(400), shalom.primaryTypeface)
        assertEquals(2, shalom.runs!!.size)
    }

    /** The system still draws a font that we cannot read, and the text is not split. */
    @Test
    @Config(sdk = [28])
    fun aFontThatCannotBeReadIsStillUsed() {
        val file = java.io.File.createTempFile("unsorted", ".ttf")
        val bytes = java.nio.ByteBuffer.wrap(sans.readBytes())
        // Turn the start of every cmap subtable into an unknown format.
        for (i in 0 until bytes.getShort(4)) {
            val record = 12 + i * 16
            if (bytes.getInt(record) != 0x636d6170) continue
            val cmap = bytes.getInt(record + 8)
            for (j in 0 until bytes.getShort(cmap + 2)) bytes.putShort(cmap + bytes.getInt(cmap + 4 + j * 8 + 4), 99)
        }
        file.writeBytes(bytes.array())
        BakeTypefaceCache.registerFont("Test Damaged", file)
        BakeTypefaceCache.setDefaultFamily("Test Damaged")
        assertNull(BakeFontRegistry.resolveWithFallback(emptyList(), 400, false, FONT_SYNTHESIS_ALL, "Hi $SHALOM"))
        assertTrue(BakeTextMeasurer(2f).measure("Hi $SHALOM", 20f, 400, 1, -1f) != 0L)
        file.delete()
    }

    @Test
    fun aBoldFileIsUsedForBoldText() {
        val regular = repoFont("examples/codex-relay/assets/fonts/Geist-Regular.ttf")
        val bold = repoFont("examples/codex-relay/assets/fonts/Geist-Bold.ttf")
        BakeTypefaceCache.registerFont("Test Geist", regular)
        BakeTypefaceCache.registerFont("Test Geist", bold)
        BakeTypefaceCache.setDefaultFamily("Test Geist")
        val paint = TextPaint().apply { textSize = 100f }
        fun width(typeface: Typeface) = paint.apply { this.typeface = typeface }.measureText("Weight matters")
        assertEquals(width(Typeface.createFromFile(regular)), width(BakeTypefaceCache.get(400)), 0f)
        assertEquals(width(Typeface.createFromFile(bold)), width(BakeTypefaceCache.get(700)), 0f)
        assertTrue(width(BakeTypefaceCache.get(700)) != width(BakeTypefaceCache.get(400)))
    }
}
