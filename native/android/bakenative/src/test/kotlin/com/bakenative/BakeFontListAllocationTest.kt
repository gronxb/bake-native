package com.bakenative

import android.app.Activity
import android.text.SpannableStringBuilder
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.applyBatchText
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Finding the font of a text that its first font covers makes no object, and an unchanged text looks for none. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BakeFontListAllocationTest {
    @get:Rule val core = CoreFontAnswers()

    // Written for each planted object, so that the compiler cannot leave it out.
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    private fun rule(family: String, file: String, ranges: List<IntRange>) = BakeFontFaceRule(
        family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
        unicodeRanges = ranges, file = font(file), assetPath = null, assets = null, isVariable = false,
    )

    private fun font(file: String) = repositoryFile("native/rust/crates/bake-text/corpus/fonts/$file")

    /**
     * Bytes for 1000 calls. The JVM itself can take a few bytes once, so this is the lowest of five rounds: what each
     * call allocates is in all of them. The warm-up runs the same loop.
     */
    private fun bytesPer1000(call: () -> Unit): Long {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                call()
                i++
            }
        }
        repeat(10) { run(10_000) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            run(1_000)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest
    }

    @After
    fun closeBundle() {
        BakeTypefaceCache.setDefaultFamily(null)
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
    }

    @Test
    fun aTextInTheFirstFontOfAListAllocatesNothing() {
        BakeFontRegistry.replaceManifestFontFaces(
            listOf(
                rule("Latin", "face/BakeFace-Regular.ttf", listOf(0x0..0x1f, 0x20..0x24f)),
                rule("Korean", "BakeCorpusSans-Regular.ttf", emptyList()),
            ),
        )
        val families = listOf("Latin", "Korean")
        val text = "HI HI HI HI"
        fun resolve() = BakeFontRegistry.resolve(families, 400, false, FONT_SYNTHESIS_ALL, text)
        assertNull("SETUP: the first font has the text", resolve()!!.runs)
        assertEquals("bytes for 1000 texts", 0L, bytesPer1000 { resolve() })
        val planted = bytesPer1000 { kept = Any(); resolve() }
        assertTrue("one object of 16 B for each text is seen: $planted B", planted >= 16_000)
    }

    /** The app's default font comes after the one named font, which has all of the text. */
    @Test
    @Config(sdk = [28, 34])
    fun aTextInItsOnlyNamedFontAllocatesNothing() {
        BakeFontRegistry.replaceManifestFontFaces(listOf(rule("Latin", "face/BakeFace-Regular.ttf", emptyList())))
        BakeTypefaceCache.registerFont("Default Korean", font("BakeCorpusSans-Regular.ttf"))
        val families = listOf("Latin")
        for (default in listOf(null, "Default Korean")) {
            BakeTypefaceCache.setDefaultFamily(default)
            fun resolve() = BakeFontRegistry.resolve(families, 400, false, FONT_SYNTHESIS_ALL, "HI HI HI HI")
            assertNull("SETUP: the named font has the text", resolve()!!.runs)
            assertEquals("default font $default: bytes for 1000 texts", 0L, bytesPer1000 { resolve() })
        }
    }

    /** Both fonts come from `registerFont` (#1009), and the second one draws a part of the text. */
    @Test
    fun anUnchangedTextInRegisteredFontsAllocatesNothing() {
        BakeTypefaceCache.registerFont("Own Latin", font("face/BakeFace-Regular.ttf"))
        BakeTypefaceCache.registerFont("Own Korean", font("BakeCorpusSans-Regular.ttf"))
        val host = createPointerTestHost(Robolectric.buildActivity(Activity::class.java).setup().get())
        val view = host.createView(VIEW_KIND_TEXT) as BakeText
        val runs = DecodedTextRuns(runs = listOf(fontRun("HI 국규", "Own Latin, Own Korean")))
        host.applyBatchText(view, runs)
        val parts = view.resolvedRuns
        assertEquals("SETUP: a part in each font", 2, parts?.size)

        assertEquals("bytes for 1000 commits", 0L, bytesPer1000 { host.applyBatchText(view, runs) })
        assertTrue("the fonts were not looked up again", parts === view.resolvedRuns)

        // The planted fault: each commit makes the font of the list again. It is compared with 0, not with the row above.
        val planted = bytesPer1000 {
            host.applyBatchText(view, runs)
            kept = BakeTypefaceCache.registeredFont("own korean", 400, false, FONT_SYNTHESIS_ALL)
        }
        assertNotNull("SETUP: the planted lookup finds the font", kept)
        assertTrue("a font made in each commit is seen: $planted B", planted >= 16_000)
    }

    /** What a key press costs in a field: nothing in the first font, else no more than the line that is typed in needs. */
    @Test
    fun aKeyInAFieldPaysOnlyForTheLineItIsIn() {
        BakeFontRegistry.replaceManifestFontFaces(
            listOf(
                rule("Latin", "face/BakeFace-Regular.ttf", emptyList()),
                rule("Korean", "BakeCorpusSans-Regular.ttf", emptyList()),
            ),
        )
        fun field(value: String): Pair<BakeFieldFonts, SpannableStringBuilder> {
            val fonts = BakeFieldFonts()
            fonts.style(400, false)
            fonts.families("Latin,Korean", FONT_SYNTHESIS_ALL)
            return fonts to SpannableStringBuilder(value).also { fonts.draw(it, 0, it.length) }
        }
        fun bytes(field: Pair<BakeFieldFonts, SpannableStringBuilder>): Long = bytesPer1000 {
            field.first.changed(1, 1, 1)
            field.first.drawChanged(field.second)
        }
        val (fonts, _) = field("HI")
        assertEquals("a commit of the same style", 0L, bytesPer1000 { fonts.style(400, false); fonts.firstFamily("Latin") })
        assertEquals("a key in the first font", 0L, bytes(field("HI HI HI\nHI")))

        val line = "HI 국규 HI"
        val short = bytes(field(line))
        val long = bytes(field(line + "\n국 HI 규".repeat(40)))
        assertTrue("SETUP: the parts of a line in two fonts are objects", short > 0)
        assertTrue("40 more lines: $long B, alone: $short B", long <= short + short / 10)

        // The planted fault: each key draws the whole text again.
        val (all, text) = field(line + "\n국 HI 규".repeat(40))
        val planted = bytesPer1000 { all.draw(text, 0, text.length) }
        assertTrue("work for every line is seen: $planted B", planted > 10 * short)
    }
}
