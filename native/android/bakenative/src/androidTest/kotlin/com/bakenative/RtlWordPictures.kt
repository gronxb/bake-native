package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test

/**
 * Not for `main`. Right-to-left words of #1086 on a device: each one in a box of its measured width with
 * `overflow: hidden` (left, blue), and without a box (right). `numbers.txt` has the widths beside Chromium's.
 */
class RtlWordPictures {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val density = context.resources.displayMetrics.density
    private val family = "Rtl Pictures"

    /** Chromium 159 at 2.625 device pixels per px. */
    private class Word(val text: String, val size: Float, val chromium: Float)

    private val words = listOf(
        Word("هرب", 40f, 78.52f), Word("אחד", 14f, 25.71f), Word("חדש", 11f, 21.27f), Word("ימין", 13f, 20.43f),
    )

    @Before
    fun fonts() {
        val files = mapOf("Sans" to 0..0x7f, "Hebrew" to 0x590..0x5ff, "Arabic" to 0x600..0x6ff)
        BakeFontRegistry.replaceManifestFontFaces(
            files.map { (script, range) ->
                val name = "BakeParity$script-Regular.ttf"
                val file = File(context.cacheDir, name)
                instrumentation.context.assets.open(name).use { from -> file.outputStream().use { from.copyTo(it) } }
                BakeFontFaceRule(
                    family = family, familyLower = family.lowercase(), weightMin = 400, weightMax = 400, italic = false,
                    unicodeRanges = listOf(range), file = file, assetPath = null, assets = null, isVariable = false,
                )
            },
        )
    }

    @After
    fun noFonts() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    private fun draw(word: Word, width: Int, height: Int, clip: Boolean): Bitmap {
        lateinit var drawn: Bitmap
        instrumentation.runOnMainSync { drawn = drawNow(word, width, height, clip) }
        return drawn
    }

    private fun drawNow(word: Word, width: Int, height: Int, clip: Boolean): Bitmap {
        val view = BakeText(context)
        view.applyText(
            str = word.text, argb = Color.BLACK, fontSizePx = word.size * density, weight = 400, maxLines = 0, textAlign = 0,
        )
        view.applyTextExtras(family, FONT_SYNTHESIS_ALL, "")
        view.box.overflowClip = clip
        view.applyFrame(0, 0, width, height)
        return Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { view.drawBakeText(Canvas(it)) }
    }

    /** The sum of the coverage of all pixels, in whole pixels. */
    private fun ink(bitmap: Bitmap): Float {
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        return pixels.sumOf { Color.alpha(it) } / 255f
    }

    @Test
    fun aWordIsWholeInABoxOfItsMeasuredWidth() {
        val folder = File(context.filesDir, "rtl-1086").apply { mkdirs() }
        val lines = mutableListOf("api ${Build.VERSION.SDK_INT}, density $density, ${Build.VERSION.RELEASE}")
        val problems = mutableListOf<String>()
        words.forEachIndexed { index, word ->
            val packed = BakeTextMeasurer(density)
                .measureStyled(family, word.text, word.size, 400, false, 0, -1f, FONT_SYNTHESIS_ALL)
            val measured = Float.fromBits((packed ushr 32).toInt())
            val height = ceil(word.size * density * 2).toInt()
            val boxed = draw(word, ceil(measured * density).toInt(), height, clip = true)
            val free = draw(word, ceil(word.size * density * 4).toInt(), height, clip = false)
            val shown = 100 * ink(boxed) / ink(free)
            val gap = 20
            val picture = Bitmap.createBitmap(boxed.width + free.width + 3 * gap, height + 2 * gap, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(picture)
            canvas.drawColor(Color.WHITE)
            val blue = Paint().apply { color = 0xffbcd4ff.toInt() }
            canvas.drawRect(gap.toFloat(), gap.toFloat(), (gap + boxed.width).toFloat(), (gap + height).toFloat(), blue)
            canvas.drawBitmap(boxed, gap.toFloat(), gap.toFloat(), null)
            canvas.drawBitmap(free, (2 * gap + boxed.width).toFloat(), gap.toFloat(), null)
            File(folder, "word-$index-api${Build.VERSION.SDK_INT}.png").outputStream()
                .use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
            val line = "word $index, ${word.size} px: measured $measured px, Chromium ${word.chromium} px, $shown % of the ink in the box"
            lines += line
            if (abs(measured - word.chromium) > 0.5f || shown < 95f) problems += line
        }
        File(folder, "numbers.txt").writeText(lines.joinToString("\n", postfix = "\n"))
        for (line in lines) println("rtl-1086 $line")
        assertEquals("", problems.joinToString("\n"))
    }
}
