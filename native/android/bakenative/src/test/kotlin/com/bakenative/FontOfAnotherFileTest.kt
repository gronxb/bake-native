package com.bakenative

import android.graphics.Paint
import android.graphics.Typeface
import android.util.LongSparseArray
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A text never gets the font of another file (#1084). Android keeps the results of
 * `Typeface.create(base, weight, italic)` under the native address of the base, also after the base is gone.
 *
 * Every round makes many fonts from one of two files, whose ascents differ, and then collects what nobody holds.
 * So many bases of a later round, with the other file, get an address that was used before. [androidAlone] shows
 * that this happens in as many rounds: without it, a green result would prove nothing.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FontOfAnotherFileTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = TemporaryFolder()

    private val files = listOf(parityFontFile("Sans"), repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf"))
    private val ascents by lazy { files.map { ascent(Typeface.createFromFile(it)) } }

    private fun ascent(font: Typeface) = Paint().run { textSize = 100f; typeface = font; -fontMetrics.ascent }

    /** Android's cache is static: other tests leave entries in it, and [androidAlone] would leave wrong ones. */
    private fun emptyAndroidsCache() = Typeface::class.java.getDeclaredField("sWeightTypefaceCache")
        .apply { isAccessible = true }.let { (it.get(null) as LongSparseArray<*>).clear() }

    @Before
    fun twoDifferentFonts() {
        noFonts()
        assertTrue("SETUP: both fonts have the ascent ${ascents[0]}", ascents[0] != ascents[1])
    }

    @After
    fun noFonts() {
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        emptyAndroidsCache()
    }

    /** The rounds with fonts that have not the ascent of the file of their round, and how many these are. */
    private fun wrongFonts(fileOf: (Int) -> File, font: (round: Int, at: Int) -> Typeface): Map<Int, Int> =
        (0 until ROUNDS).associateWith { round ->
            val expected = ascents[files.indexOf(fileOf(round))]
            val wrong = (0 until FONTS).count { ascent(font(round, it)) != expected }
            repeat(3) {
                System.gc()
                System.runFinalization()
                Thread.sleep(10)
            }
            wrong
        }.filterValues { it > 0 }

    private fun inTurn(round: Int) = files[round % 2]

    /** Calibration: only the first round, which finds no address of an earlier one, must be right. */
    @Test
    fun androidAlone() {
        val wrong = wrongFonts(::inTurn) { round, _ -> Typeface.create(Typeface.createFromFile(inTurn(round)), 700, false) }
        val fonts = wrong.values.sum()
        assertTrue("SETUP: only $fonts of ${ROUNDS * FONTS} fonts are of the other file: $wrong", fonts >= ROUNDS * FONTS / 10)
    }

    @Test
    fun boldFromARegularFile() {
        val rules = (0 until ROUNDS).flatMap { round ->
            List(FONTS) { regularRule("Family $round-$it", inTurn(round).copyTo(File(folder.root, "$round-$it.ttf"))) }
        }
        BakeFontRegistry.replaceManifestFontFaces(rules)
        assertEquals("rounds with fonts of another file", emptyMap<Int, Int>(), wrongFonts(::inTurn) { round, at -> bold("Family $round-$at") })
    }

    /** The app registers another file under the name of the default font. The font before is garbage only then. */
    @Test
    fun boldAfterTheDefaultFontsFileWasReplaced() {
        val fileOf = { round: Int -> inTurn(round / 2) }
        val wrong = wrongFonts(fileOf) { round, at ->
            val file = File(folder.root, "$at.ttf").also { it.delete() }
            BakeTypefaceCache.registerFont("Brand $at", fileOf(round).copyTo(file))
            BakeTypefaceCache.setDefaultFamily("Brand $at")
            BakeTypefaceCache.get(700)
        }
        assertEquals("rounds with fonts of another file", emptyMap<Int, Int>(), wrong)
    }

    private companion object {
        const val ROUNDS = 8
        const val FONTS = 40
    }
}

internal fun regularRule(family: String, file: File) = BakeFontFaceRule(
    family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
    unicodeRanges = emptyList(), file = file, assetPath = null, assets = null, isVariable = false,
)

internal fun bold(family: String): Typeface =
    BakeFontRegistry.resolve(listOf(family), 700, false, FONT_SYNTHESIS_ALL, "Ag")!!.primaryTypeface
