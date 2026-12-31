package com.bakenative

import android.graphics.Typeface
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The font of a generic family: its file in the `fonts.xml` of Android 9 to 11, and that it is read once. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class BakeSystemFontsTest {
    private val list = """
        <?xml version="1.0" encoding="utf-8"?>
        <familyset version="23">
            <!-- <family name="serif"><font>Comment.ttf</font></family> -->
            <family name="sans-serif">
                <font weight="100" style="italic">Roboto-ThinItalic.ttf</font>
                <font weight="100" style="normal">Roboto-Thin.ttf</font>
            </family>
            <alias name="arial" to="sans-serif" />
            <family name="serif">
                <font weight="400" style="normal">NotoSerif.ttf
                    <axis tag="wght" stylevalue="400" />
                </font>
            </family>
            <family lang="und-Kore"><font weight="400" style="normal">NotoSansCJK.ttc</font></family>
        </familyset>
    """.trimIndent()

    private fun fileOf(family: String) = BakeSystemFonts.fileOf(family, list.byteInputStream())

    @Test
    fun theFirstUprightFontOfTheFamily() {
        assertEquals("Roboto-Thin.ttf", fileOf("sans-serif"))
        assertEquals("NotoSerif.ttf", fileOf("serif"))
        assertNull(fileOf("monospace"))
    }

    /** Each new style of a family asks again, and reading the list takes long. */
    @Test
    fun aFamilyIsReadOnceAlsoWhenItsFileIsNotFound() {
        val reads = ArrayList<String>()
        val latin = BakeGlyphs { it < 0x250 }
        val families = BakeFamilyGlyphs { family, _ ->
            reads.add(family)
            if (family == "serif") latin else null
        }
        repeat(2) {
            assertNull(families.of("monospace", Typeface.MONOSPACE))
            assertSame(latin, families.of("serif", Typeface.SERIF))
        }
        assertEquals(listOf("monospace", "serif"), reads)
    }
}
