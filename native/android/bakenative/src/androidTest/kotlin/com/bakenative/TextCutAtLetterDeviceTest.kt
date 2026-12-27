package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/**
 * `TextCutAtLetterTest` on the device's own text library, which decides how wide a letter is and what one letter is. It
 * uses no name that is new with the cut at a letter, so it also runs on the code before it.
 */
class TextCutAtLetterDeviceTest {
    @get:Rule val device = TextOnDevice()

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", device.font("BakeParitySans-Regular.ttf"))
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    private fun view(text: String, width: Int): BakeText {
        val view = BakeText(device.context)
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = 16f, weight = 400, maxLines = 1, textAlign = 0,
            textOverflow = 5, lineHeightPx = 24f,
        )
        view.applyFrame(0, 0, width, 24)
        return view
    }

    private fun BakeText.shown(canvas: Canvas): String {
        drawBakeText(canvas)
        return (staticLayout?.text ?: textValue).toString()
    }

    private fun canvas(width: Int) = Canvas(Bitmap.createBitmap(width, 24, Bitmap.Config.ARGB_8888))

    /** The kept texts of Chromium 159.0.8154.6, `docs/design/cut-words/nowrap.cjs`. */
    @Test
    fun aTextOnOneLineIsCutAtALetter() {
        for ((text, width, kept) in listOf(
            Triple(LIST, 120, "Cache the pro"), Triple(LIST, 99, "Cache the "), Triple(LIST, 22, "C"), Triple(LIST, 8, "C"),
            Triple("Internationalization", 100, "Internation"),
        )) {
            val shown = view(text, width).shown(canvas(width))
            device.say("\"$text\" in $width px: \"$shown\"")
            assertEquals("$width px", "$kept\u2026", shown)
        }
    }

    /** The picture is `cut-emoji-<API level>.png` in the cache folder of the test app. */
    @Test
    fun anEmojiStaysWholeAtTheCut() {
        val family = "\ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67\u200d\ud83d\udc66"
        val widths = (20..160 step 10).toList()
        val sheet = Bitmap.createBitmap(170, widths.size * 24, Bitmap.Config.ARGB_8888).apply { eraseColor(Color.WHITE) }
        val canvas = Canvas(sheet)
        val shown = widths.mapIndexed { row, width ->
            canvas.save()
            canvas.translate(0f, row * 24f)
            view(family.repeat(30), width).shown(canvas).also { canvas.restore() }
        }
        val name = "cut-emoji-${Build.VERSION.SDK_INT}.png"
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, name)
        file.outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
        device.say("the picture: $file")
        for ((width, text) in widths.zip(shown)) {
            assertTrue("$width px: no sign in \"$text\"", text.endsWith("\u2026"))
            val kept = text.removeSuffix("\u2026")
            assertTrue("$width px: ${kept.length} characters", kept.isNotEmpty() && kept.length % family.length == 0)
        }
    }

    /** No limit on the time: the log has the numbers, to compare with the code before. */
    @Test
    fun aHundredCutTitlesAreDrawn() {
        val canvas = canvas(120)
        repeat(20) { round ->
            // Other texts in each round, so that no cache of Android has their letters' places.
            val titles = List(100) { view("Title $round-$it of the product list that is far too long for its row", 120) }
            val start = System.nanoTime()
            for (title in titles) title.drawBakeText(canvas)
            device.say("round $round: 100 cut titles, first draw, ${(System.nanoTime() - start) / 1000} us")
            for (title in titles) assertTrue("cut", checkNotNull(title.staticLayout).text.endsWith("\u2026"))
        }
    }

    private companion object {
        const val LIST = "Cache the product list and more"
    }
}
