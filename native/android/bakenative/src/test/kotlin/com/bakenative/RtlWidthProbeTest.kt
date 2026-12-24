package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.text.Layout
import android.text.TextPaint
import java.io.File
import java.util.Locale
import kotlin.math.ceil
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Prints only, for a decision about right-to-left texts: the width BakeTextMeasurer gives, the width Android draws, and
 * what a box of the measured width shows. Chromium's widths are those of tests/e2e/parity5/rtl-width-probe.mjs.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RtlWidthProbeTest {
    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    @Before
    fun parityFonts() {
        for (name in listOf("Arabic", "Hebrew")) {
            BakeTypefaceCache.registerFont("Bake Parity $name", File(fonts, "BakeParity$name-Regular.ttf"))
        }
    }

    /** "Two Files": the Latin font and that of [script]. CoreFontAnswers knows a family of two such files, not of three. */
    private fun twoFiles(script: String, range: CharRange) {
        BakeFontRegistry.replaceManifestFontFaces(
            listOf("Sans" to 0..0x7f, script to range.first.code..range.last.code).map { (name, letters) ->
                BakeFontFaceRule(
                    family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                    italic = false, unicodeRanges = listOf(letters), file = File(fonts, "BakeParity$name-Regular.ttf"),
                    assetPath = null, assets = null, isVariable = false,
                )
            },
        )
    }

    @After
    fun systemFont() {
        BakeFontRegistry.replaceManifestFontFaces(emptyList())
        BakeTypefaceCache.setDefaultFamily(null)
    }

    private val density get() = RuntimeEnvironment.getApplication().resources.displayMetrics.density

    /** [family] empty: the default font alone. */
    private fun measured(measurer: BakeTextMeasurer, text: String, family: String): Float {
        val packed = if (family.isEmpty()) {
            measurer.measure(text, SIZE / density, 400, 0, -1f)
        } else {
            measurer.measureStyled(family, text, SIZE / density, 400, false, 0, -1f, FONT_SYNTHESIS_ALL)
        }
        return Float.fromBits((packed ushr 32).toInt()) * density
    }

    /** The view with [text] in a box of [width], and the number of its pixel columns with ink. */
    private fun drawn(text: String, width: Float, family: String): Pair<BakeText, Int> {
        val view = BakeText(RuntimeEnvironment.getApplication())
        val frame = ceil(width).toInt()
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = SIZE, weight = 400, maxLines = 0, textAlign = 0,
            insetRightPx = frame - width,
        )
        view.applyTextExtras(family, FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, frame, HEIGHT)
        val bitmap = Bitmap.createBitmap(frame, HEIGHT, Bitmap.Config.ARGB_8888)
        view.drawBakeText(Canvas(bitmap))
        val pixels = IntArray(frame * HEIGHT)
        bitmap.getPixels(pixels, 0, frame, 0, 0, frame, HEIGHT)
        val ink = (0 until frame).count { x -> (0 until HEIGHT).any { Color.alpha(pixels[it * frame + x]) > 64 } }
        return view to ink
    }

    private fun number(value: Float) = String.format(Locale.ROOT, "%.2f", value)

    private fun report(text: String, family: String, chromium: Float) {
        val width = measured(BakeTextMeasurer(density), text, family)
        val (wide, wideInk) = drawn(text, 2000f, family)
        val (box, boxInk) = drawn(text, width, family)
        val line = wide.staticLayout?.getLineWidth(0)
        println(
            "RTL-WIDTH api ${Build.VERSION.SDK_INT} ${family.ifEmpty { "one font" }} \"$text\": measured ${number(width)}, " +
                "drawn ${line?.let(::number) ?: "no layout"}, Chromium ${number(chromium)}, " +
                "measured - drawn ${line?.let { number(width - it) }}; ink columns in a wide box $wideInk, " +
                "in a box of the measured width $boxInk on ${box.staticLayout?.lineCount} line(s)",
        )
    }

    @Test
    fun texts() {
        for ((text, chromium) in TEXTS) {
            if (text.any { it in ARABIC_LETTERS }) twoFiles("Arabic", ARABIC_LETTERS) else twoFiles("Hebrew", HEBREW_LETTERS)
            report(text, "Two Files", chromium)
        }
        BakeTypefaceCache.setDefaultFamily("Bake Parity Arabic")
        for ((text, chromium) in TEXTS.take(2) + WORDS) report(text, "", chromium)
    }

    /** All pairs and triples of the letters of each script, in one font. */
    @Test
    fun largestDifferences() {
        for ((name, letters) in listOf("Arabic" to ARABIC, "Hebrew" to HEBREW)) {
            BakeTypefaceCache.setDefaultFamily("Bake Parity $name")
            val measurer = BakeTextMeasurer(density)
            val paint = TextPaint().apply { textSize = SIZE }
            val from = letters.filter { it.isLetter() }.toSet()
            val words = from.flatMap { a -> from.flatMap { b -> listOf("$a$b") + from.map { "$a$b$it" } } }
            val differences = words.map { word ->
                paint.typeface = BakeTypefaceCache.getForText(word, 400)
                val width = Layout.getDesiredWidth(word, paint)
                Triple(word, width, measured(measurer, word, "") - width)
            }
            for (one in listOf(differences.minByOrNull { it.third }!!, differences.maxByOrNull { it.third }!!)) {
                println(
                    "RTL-WIDTH api ${Build.VERSION.SDK_INT} $name, ${words.size} words, largest: \"${one.first}\" " +
                        "drawn ${number(one.second)}, measured - drawn ${number(one.third)}",
                )
            }
            println("RTL-WIDTH api ${Build.VERSION.SDK_INT} $name, over 1 px: ${differences.count { it.third > 1f }} too wide, ${differences.count { it.third < -1f }} too narrow")
        }
    }

    private companion object {
        const val SIZE = 40f
        const val HEIGHT = 300
        val ARABIC_LETTERS = '\u0600'..'\u06ff'
        val HEBREW_LETTERS = '\u0590'..'\u05ff'
        const val ARABIC = "مرحبا بالعالم، هذه فقرة عربية قصيرة."
        const val HEBREW = "שלום עולם, זוהי פסקה ארוכה שנשברת על פני כמה שורות בתוך כרטיס צר."

        /** Each text with its width in Chromium. */
        val TEXTS = listOf(
            "مرحبا" to 84.17f, "عربية" to 79.89f, ARABIC to 561.03f, "HH عربية .H" to 196.31f,
            "שלום" to 89.09f, HEBREW to 1208.75f, "HH .HH שלום .H" to 283.83f,
            // Words of the parity screen Rtl.tsrx.
            "אחד" to 73.45f, "שניים" to 93.56f, "חדש" to 77.38f, "ימין" to 62.89f,
        )

        /** The words of the Chromium probe with the largest difference in each direction. */
        val WORDS = listOf("هرب" to 78.53f, "بره" to 41.20f)
    }
}
