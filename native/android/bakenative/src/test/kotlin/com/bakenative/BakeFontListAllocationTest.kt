package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Finding the font of a text that its first font covers makes no object. */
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
    fun closeBundle() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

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
}
