package com.bakenative

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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

    private fun rule(family: String, file: String, ranges: List<IntRange>) = BakeFontFaceRule(
        family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
        unicodeRanges = ranges, file = repositoryFile("native/rust/crates/bake-text/corpus/fonts/$file"), assetPath = null,
        assets = null, isVariable = false,
    )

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
        val bean = allocationCounter()
        repeat(20_000) {
            resolve()
            bean.currentThreadAllocatedBytes
        }
        val before = bean.currentThreadAllocatedBytes
        repeat(1_000) { resolve() }
        assertEquals("bytes for 1000 texts", 0L, bean.currentThreadAllocatedBytes - before)
    }
}
