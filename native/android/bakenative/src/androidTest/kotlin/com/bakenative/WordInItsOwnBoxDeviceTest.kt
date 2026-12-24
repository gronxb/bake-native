package com.bakenative

import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/** The words of `TextLayoutSizeTest`, with the text library of the device. Android 9 has one of its own (#514). */
class WordInItsOwnBoxDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    @Test
    fun aWordInABoxOfItsOwnWidthStaysWhole() {
        val font = File(instrumentation.targetContext.cacheDir, "word-in-its-own-box.ttf")
        instrumentation.context.assets.open("BakeParitySans-Regular.ttf").use { from ->
            font.outputStream().use { from.copyTo(it) }
        }
        BakeTypefaceCache.registerFont("Word In Its Own Box", font)
        BakeTypefaceCache.setDefaultFamily("Word In Its Own Box")
        assertEquals("", WordsInTheirOwnBox.cut())
    }
}
