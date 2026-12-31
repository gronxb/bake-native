package com.bakenative

import org.junit.Assert.assertEquals
import org.junit.Test

/** When the open pages hear of the app's fonts. */
class BakeFontNoticeTest {
    private val posted = ArrayList<() -> Unit>()
    private var told = 0
    private val notice = BakeFontNotice(post = { posted.add(it) }, tell = { told++ })

    private fun runPosted() = posted.toList().also { posted.clear() }.forEach { it() }

    @Test
    fun severalFontsInARowAreToldOnce() {
        repeat(3) { notice.after { BakeTextLines.fontsChanged() } }
        assertEquals("never inside the call of the app", 0, told)
        runPosted()
        assertEquals(1, told)
    }

    @Test
    fun aLaterFontIsToldAgain() {
        repeat(2) {
            notice.after { BakeTextLines.fontsChanged() }
            runPosted()
        }
        assertEquals(2, told)
    }

    @Test
    fun aFontThatIsThereAlreadyIsNotTold() {
        notice.after { }
        assertEquals(0, posted.size)
    }
}
