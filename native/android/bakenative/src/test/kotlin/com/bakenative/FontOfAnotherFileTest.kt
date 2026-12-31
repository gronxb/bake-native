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
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.lang.management.ManagementFactory
import javax.management.ObjectName

/**
 * A text never gets the font of another file (#1084). Android keeps the results of
 * `Typeface.create(base, weight, italic)` under the native address of the base, also after the base is gone.
 * A later base at that address gets the font of the old one.
 *
 * When an address is used again is up to the memory allocator. So [basesLiveAsLongAsAndroidsEntries] and
 * [replacedDefaultFontsLiveAsLongAsAndroidsEntries] check the reason, without chance: no base may be gone while
 * Android still has an entry for it. The other tests look at the fonts themselves.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FontOfAnotherFileTest {
    @get:Rule val core = CoreFontAnswers()
    @get:Rule val folder = FontTestFolder()

    private val files = listOf(parityFontFile("Sans"), repositoryFile("native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf"))
    private val ascents by lazy { files.map { ascent(Typeface.createFromFile(it)) } }

    private fun ascent(font: Typeface) = Paint().run { textSize = 100f; typeface = font; -fontMetrics.ascent }

    private fun androidsCache() = Typeface::class.java.getDeclaredField("sWeightTypefaceCache")
        .apply { isAccessible = true }.get(null) as LongSparseArray<*>

    /** The cache is static, so other tests leave entries in it. The fonts are held on: they must not free addresses. */
    private fun emptyAndroidsCache() {
        val cache = androidsCache()
        for (i in 0 until cache.size()) held += cache.valueAt(i)!!
        cache.clear()
    }

    /** The typefaces that somebody holds, after a collection. */
    private fun liveTypefaces(): Int {
        val histogram = ManagementFactory.getPlatformMBeanServer().invoke(
            ObjectName("com.sun.management:type=DiagnosticCommand"), "gcClassHistogram",
            arrayOf<Any?>(emptyArray<String>()), arrayOf(Array<String>::class.java.name),
        ) as String
        return Regex("""^\s*\d+:\s+(\d+)\s+\d+\s+android\.graphics\.Typeface(\s|$)""", RegexOption.MULTILINE)
            .findAll(histogram).sumOf { it.groupValues[1].toInt() }
    }

    /**
     * How many bases are gone that Android has an entry for, after [draw]. The entry itself holds its styled font,
     * so with all bases alive there are at least two typefaces for each entry. [draw] uses one style for each base.
     */
    private fun basesGone(draw: () -> Unit): Int {
        // Lets the registry drop what it made for the test before, which must not happen in between.
        BakeFontRegistry.resolve(listOf("serif"), 400, false, FONT_SYNTHESIS_ALL, "Ag")
        emptyAndroidsCache()
        val before = liveTypefaces()
        draw()
        val entries = androidsCache().size()
        return if (entries == 0) 0 else maxOf(0, 2 * entries - (liveTypefaces() - before))
    }

    /** Takes the addresses that other tests freed. Else a new base gets one of them, and not that of an old base. */
    private fun fillFreeAddresses() {
        for (weight in 1..1000) for (italic in listOf(false, true)) held += Typeface.create(Typeface.DEFAULT, weight, italic)
    }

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
        (0 until ROUNDS).also { fillFreeAddresses() }.associateWith { round ->
            val expected = ascents[files.indexOf(fileOf(round))]
            val wrong = (0 until FONTS).count { ascent(font(round, it)) != expected }
            repeat(2) {
                System.gc()
                System.runFinalization()
                Thread.sleep(10)
            }
            wrong
        }.filterValues { it > 0 }

    private fun inTurn(round: Int) = files[round % 2]

    /** Calibration: Android alone does not hold them. */
    @Test
    fun androidAloneHoldsNoBase() {
        val gone = basesGone { repeat(FONTS) { Typeface.create(Typeface.createFromFile(inTurn(it)), 700, false) } }
        assertTrue("SETUP: $gone of $FONTS bases are gone", gone > 0)
    }

    @Test
    fun basesLiveAsLongAsAndroidsEntries() {
        val rules = List(FONTS) { regularRule("Family $it", inTurn(it).copyTo(File(folder.root, "$it.ttf"))) }
        BakeFontRegistry.replaceManifestFontFaces(rules)
        assertEquals("bases gone", 0, basesGone { for (rule in rules) bold(rule.family) })
    }

    @Test
    fun replacedDefaultFontsLiveAsLongAsAndroidsEntries() =
        assertEquals("bases gone", 0, basesGone { for (round in 0..1) repeat(FONTS) { replacedDefaultFont(it, inTurn(round)) } })

    @Test
    fun boldFromARegularFile() {
        val rules = (0 until ROUNDS).flatMap { round ->
            List(FONTS) { regularRule("Family $round-$it", inTurn(round).copyTo(File(folder.root, "$round-$it.ttf"))) }
        }
        BakeFontRegistry.replaceManifestFontFaces(rules)
        assertEquals("rounds with fonts of another file", emptyMap<Int, Int>(), wrongFonts(::inTurn) { round, at -> bold("Family $round-$at") })
    }

    /** The app registers [file] under the name of a default font from before, and deletes that one's file. */
    private fun replacedDefaultFont(name: Int, file: File): Typeface {
        val copy = File(folder.fonts, "default-$name.ttf")
        if (copy.exists()) assertTrue(folder.deleteFont(copy))
        // The names stay registered, so another test uses others.
        val family = "Brand ${folder.root.name} $name"
        BakeTypefaceCache.registerFont(family, file.copyTo(copy))
        BakeTypefaceCache.setDefaultFamily(family)
        return BakeTypefaceCache.get(700)
    }

    /** The font before is garbage only when its file is replaced, so the files change every second round. */
    @Test
    fun boldAfterTheDefaultFontsFileWasReplaced() {
        val fileOf = { round: Int -> inTurn(round / 2) }
        val wrong = wrongFonts(fileOf) { round, at -> replacedDefaultFont(at, fileOf(round)) }
        assertEquals("rounds with fonts of another file", emptyMap<Int, Int>(), wrong)
    }

    private companion object {
        const val ROUNDS = 10
        const val FONTS = 5
        val held = ArrayList<Any>()
    }
}

internal fun regularRule(family: String, file: File) = BakeFontFaceRule(
    family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
    unicodeRanges = emptyList(), file = file, assetPath = null, assets = null, isVariable = false,
)

internal fun bold(family: String): Typeface =
    BakeFontRegistry.resolve(listOf(family), 700, false, FONT_SYNTHESIS_ALL, "Ag")!!.primaryTypeface
