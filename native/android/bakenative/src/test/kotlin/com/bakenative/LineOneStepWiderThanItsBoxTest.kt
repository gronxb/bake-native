package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Chromium keeps a line that is up to 1/64 device px wider than its box, and breaks one that is 2/64 wider. Measured
 * with Chromium 159.0.8154.6 on Windows and the font file of this test, at `--force-device-scale-factor` 1, 2, 2.625
 * and 3: 400 of 400 lines are kept with one step and 0 of 400 with two, as the last line and inside a text.
 *
 * Every text here has more lines after its first one. [BakeTextLineBreaker.SLACK_DP] is about a text that is one line.
 * The step is one of the device. With 1/64 CSS px a line could be 2 steps wider at density 2 and up to 3 at density 3:
 * [aLineTwoStepsWiderThanItsBoxBreaks] rejects that. The 6,000 texts do not, none of them is that close.
 *
 * The API 28 rows have Android 9's Java code, not its text library.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LineOneStepWiderThanItsBoxTest {
    private val densities = listOf(160 to 1f, 320 to 2f, 420 to 2.625f, 480 to 3f)

    // By the font's widths the first line is 280.005 px wide in the first two texts and 280.020 px in the others.
    private val oneStepOver = listOf(
        "R1088 madavepa kezavapen kasavasans genavase gakavavan dedavavens" to 2,
        "R3677 kepezave kamezazan gegezazens gabezaba deveveben dapevedans bemevede bagevegan zebavegens" to 3,
    )
    private val moreStepsOver = listOf(
        "R1928 magakava kebakaven kavagezans gepageze gamageban degagebens" to 3,
        "R2075 gekazage gadazakan dezavekens dasavema benavemen bakavenans zebevene zavevapan vepevapens" to 4,
    )

    @Before
    fun benchFont() {
        val file = repositoryFile("packages/core/fonts/Geist-Variable.ttf")
        BakeTypefaceCache.registerFont(file.name, file)
        BakeTypefaceCache.setDefaultFamily(file.name)
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** Width and height in dp of [text] at 15 dp. No limit: -1. */
    private fun measured(density: Float, text: String, widthDp: Float): Pair<Float, Float> {
        val packed = BakeTextMeasurer(density).measure(text, 15f, 400, 0, widthDp)
        return Float.fromBits((packed ushr 32).toInt()) to Float.fromBits(packed.toInt())
    }

    private fun measuredLines(density: Float, text: String, widthDp: Float): Int =
        (measured(density, text, widthDp).second / measured(density, text, -1f).second).roundToInt()

    /** The lines that a view draws in a content box of [boxPx]. */
    private fun drawnLines(density: Float, text: String, boxPx: Float): List<String> {
        val frame = boxPx.toInt() + 1
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = text, argb = Color.BLACK, fontSizePx = 15f * density, weight = 400, maxLines = 0, textAlign = 0,
            insetRightPx = frame - boxPx,
        )
        view.applyFrame(0, 0, frame, (120 * density).toInt())
        view.drawBakeText(Canvas(Bitmap.createBitmap(frame, view.height, Bitmap.Config.ARGB_8888)))
        val layout = checkNotNull(view.staticLayout) { "SETUP: $text at $density has no layout of its own" }
        return (0 until layout.lineCount).map { text.substring(layout.getLineStart(it), layout.getLineEnd(it)).trim() }
    }

    private fun <T> atEachDensity(from: List<Pair<Int, Float>> = densities, rows: (Float) -> List<T>): List<T> =
        from.flatMap { (dpi, density) ->
            RuntimeEnvironment.setQualifiers("+${dpi}dpi")
            rows(density)
        }

    /** What is wrong with [texts] in a box of 280 dp, against the number of lines in Chromium. */
    private fun wrong(texts: List<Pair<String, Int>>, from: List<Pair<Int, Float>>) = atEachDensity(from) { density ->
        texts.mapNotNull { (text, chromium) ->
            val measured = measuredLines(density, text, 280f)
            val drawn = drawnLines(density, text, 280f * density).size
            if (measured == chromium && drawn == chromium) null
            else "${text.take(5)} at $density: $measured lines measured, $drawn drawn, Chromium $chromium"
        }
    }

    @Test
    fun aLineOf280Point005PxStaysInABoxOf280Px() = assertEquals(emptyList<String>(), wrong(oneStepOver, densities))

    /**
     * The limit of the rule. At 2.625 Chromium on Windows keeps these two: it adds up narrower letters at 39.375 px.
     * That is not the rule of this test, so that density is left out.
     */
    @Test
    fun aLineOf280Point020PxBreaksInABoxOf280Px() =
        assertEquals(emptyList<String>(), wrong(moreStepsOver, densities.filter { it.second != 2.625f }))

    /** The first line of [text] in a box that is [steps] of 1/64 device px narrower than [first]. */
    private fun rows(steps: Int): List<String> = atEachDensity { density ->
        (oneStepOver + moreStepsOver).flatMap { (text, _) ->
            val words = text.split(' ')
            (2..4).mapNotNull { count ->
                val first = words.take(count).joinToString(" ")
                val units = (measured(density, first, -1f).first * density * 64f).roundToInt()
                val drawn = drawnLines(density, text, (units - steps) / 64f).first()
                val expected = words.take(if (steps < 2) count else count - 1).joinToString(" ")
                if (drawn == expected) null else "at $density, $steps steps: \"$drawn\" for \"$expected\""
            }
        }
    }

    /** Word [k] of the bench page of #1008 (`src/test/chromium/line-fit.mjs` measures the same texts). */
    private fun word(k: Int): String {
        var rest = (k.toLong() * 7919 % 160_000).toInt()
        val letters = StringBuilder()
        repeat(4) {
            val syllable = rest % 20
            letters.append("bdgkmnpsvz"[syllable / 2]).append("ae"[syllable % 2])
            rest /= 20
        }
        return letters.append(listOf("", "n", "ns")[k % 3]).toString()
    }

    private fun benchText(row: Int): String =
        "R" + row.toString().padStart(4, '0') + (0 until 4 + row % 6).joinToString("") { " " + word(row * 9 + it) }

    /**
     * Texts 100 to 6099 of the bench page, 100 for each line of the file. It has Chromium's number of lines for each,
     * the same at 1, 2 and 3. At 2.625 Chromium on Windows has one line less for R1928 and R2075, see above.
     */
    @Test
    fun the6000TextsOfTheBenchPageHaveTheLinesOfChromium() {
        val chromium = javaClass.getResource("/line-fit-chromium.txt")!!.readText().filter { it.isDigit() }.map { it.digitToInt() }
        assertEquals("SETUP", 6000 to 16_529, chromium.size to chromium.sum())
        for ((text, _) in oneStepOver + moreStepsOver) assertEquals("SETUP", text, benchText(text.substring(1, 5).toInt()))
        val wrong = atEachDensity { density ->
            val one = measured(density, "R", -1f).second
            chromium.mapIndexedNotNull { i, lines ->
                val measured = (measured(density, benchText(100 + i), 280f).second / one).roundToInt()
                if (measured == lines) null else "R${100 + i} at $density: $measured lines, Chromium $lines"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun aLineAsWideAsItsBoxStays() = assertEquals(emptyList<String>(), rows(0))

    @Test
    fun aLineOneStepWiderThanItsBoxStays() = assertEquals(emptyList<String>(), rows(1))

    @Test
    fun aLineTwoStepsWiderThanItsBoxBreaks() = assertEquals(emptyList<String>(), rows(2))
}
