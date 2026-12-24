package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The file of a generic family in the `fonts.xml` of Android 9 to 11. */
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
}
