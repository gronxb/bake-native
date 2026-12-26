package com.bakenative

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Giving a part of a text another color alone moves no letter: the kerning goes on over the edge of the color, as in
 * Chromium 159.0.8154.6. The font is the one of the system. The root is smaller than the window and not at its corner.
 * Needs the JNI libraries.
 */
class SeamKerningDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: ImeTestPlainActivity
    private lateinit var root: BakeNativeRootView

    private fun <T> read(value: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(value) }
        return result!!.getOrThrow()
    }

    private fun texts(view: View): List<BakeText> =
        listOfNotNull(view as? BakeText) +
            ((view as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { texts(g.getChildAt(it)) } } ?: emptyList())

    @After
    fun close() = read { activity.finish() }

    private fun ink(text: BakeText): Pair<Int, Int> {
        val bitmap = Bitmap.createBitmap(text.width, text.height, Bitmap.Config.ARGB_8888)
        text.draw(Canvas(bitmap))
        val columns = (0 until text.width).filter { x ->
            (0 until text.height).any { Color.alpha(bitmap.getPixel(x, it)) > 64 }
        }
        return columns.first() to columns.last()
    }

    private fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
    }

    /**
     * The core sends a new pair of letters behind the second text, in one question, and a known pair not at all. The
     * letters of the pair must not change the text before them: here it ends in a mark and in an Arabic letter that joins.
     */
    @Test
    fun aTextHasTheSameAdvancesWithANewPairAndWithAKnownOne() {
        open()
        val words = listOf("A" to "Ve\u0301", "\u05D0" to "\u05D1 \u0645\u062D", "A" to "V \u0645\u062D")
        read {
            val measurer = BakeTextMeasurer(activity.resources.displayMetrics.density)
            // The level of each part is even (left to right) or odd.
            val parts = listOf(listOf(3 to 0), listOf(4 to 1), listOf(2 to 0, 4 to 1))
            words.forEachIndexed { i, (first, second) ->
                val own = parts[i]
                val pair = first + second[0]
                val rtl = if (i == 1) 1 else 0
                val ends = listOf(2, 3, 4).map { second.length + it to rtl }
                val cuts = { all: List<Pair<Int, Int>> -> all.map { (end, odd) -> end * 2 + odd }.toIntArray() }
                val known = measurer.runAdvances(
                    "", second, 44f, 400, false, rtl == 1, 0, if (own.size > 1) cuts(own) else null,
                ).take(second.length)
                val new = measurer.runAdvances("", second + pair + pair, 44f, 400, false, false, 0, cuts(own + ends))
                assertEquals("the advances of word $i", known, new.take(second.length))
                assertTrue("SETUP: the pair of word $i has a width", new[second.length] > 0f)
            }
            // The first paragraph of each word asks for its pair, the second one knows it.
            show(words.flatMap { (a, b) -> listOf(listOf(a, b), listOf(a, b)) })
        }
        SystemClock.sleep(500)
        read {
            val views = texts(root)
            assertEquals("SETUP: the texts", 2 * words.size, views.size)
            words.indices.forEach { i ->
                val (new, known) = views[2 * i] to views[2 * i + 1]
                assertEquals("the box of word $i", new.width, known.width)
                assertEquals("the ink of word $i", ink(new), ink(known))
            }
        }
    }

    /** Two paragraphs for each word: in one color, and with its second part in red. */
    @Test
    fun aColorAloneMovesNoLetter() {
        open()
        val words = listOf("A" to "V", "T" to "o", "L" to "T", "P" to ".", "x " to "T")
        read { show(words.flatMap { (a, b) -> listOf(listOf(a + b), listOf(a, b)) }) }
        SystemClock.sleep(500)
        read {
            val dp = activity.resources.displayMetrics.density
            val views = texts(root)
            assertEquals(
                "SETUP: the texts", words.flatMap { (a, b) -> listOf(a + b, a + b) }, views.map { it.textValue.toString() },
            )
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
                typeface = BakeTypefaceCache.get(400, false)
                textSize = 44 * dp
            }
            val kerning = words.map { (a, b) -> paint.measureText(a + b) - paint.measureText(a) - paint.measureText(b) }
            assertTrue("SETUP: \"AV\" and \"To\" have kerning, $kerning px", abs(kerning[0]) > 2f && abs(kerning[1]) > 2f)
            val wrong = words.indices.mapNotNull { i ->
                val (one, two) = views[2 * i] to views[2 * i + 1]
                val (want, got) = ink(one) to ink(two)
                val same = abs(one.width - two.width) <= 1 && abs(want.first - got.first) <= 1 &&
                    abs(want.second - got.second) <= 1
                if (same) null
                else "${words[i]}: ink $got in ${two.width} px, in one color $want in ${one.width} px, kerning ${kerning[i]} px"
            }
            assertEquals(emptyList<String>(), wrong)
        }
    }

    /**
     * A color inside a joined word leaves each letter the form and the place it has in one color, as in Chromium
     * 159.0.8154.6. Lam and alef can be one sign of the font: it is drawn whole, in the color of the lam.
     */
    @Test
    fun aColorInsideAJoinedWordMovesNoLetter() {
        open()
        val words = listOf(
            "\u0645" to "\u062D\u0645\u062F", "\u0645\u062D" to "\u0645\u062F", "\u0645\u064F" to "\u062D\u0645",
            "see \u0645" to "\u062D\u0645\u062F now", "ab 1 \u0645" to "\u062D\u0645 2",
            "\u0644" to "\u0627", "\u0628\u0644" to "\u0627\u0645",
        )
        read { show(words.flatMap { (a, b) -> listOf(listOf(a + b), listOf(a, b)) }) }
        SystemClock.sleep(500)
        read {
            val views = texts(root)
            assertEquals("SETUP: the texts", 2 * words.size, views.size)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = views[0].paint.textSize }
            val (first, second) = words[0]
            val apart = paint.measureText(first) + paint.measureText(second)
            assertTrue("SETUP: joined letters have other widths", abs(apart - paint.measureText(first + second)) > 1f)
            val wrong = words.indices.mapNotNull { i ->
                val (one, two) = views[2 * i] to views[2 * i + 1]
                assertTrue("SETUP: word $i has pieces from the core", two.hasInlinePaint)
                val (missing, added) = inkBeside(one, two) to inkBeside(two, one)
                if (missing == 0 && added == 0 && abs(one.width - two.width) <= 1) null
                else "${words[i]}: ${two.width} px, in one color ${one.width} px, $missing pixels are missing and $added are new"
            }
            assertEquals(emptyList<String>(), wrong)
        }
    }

    /** How many pixels of [text] have ink where [other] has none, also not in a pixel beside it. */
    private fun inkBeside(text: BakeText, other: BakeText): Int {
        val (own, others) = listOf(text, other).map { view ->
            Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { view.draw(Canvas(it)) }
        }
        fun near(x: Int, y: Int) = (y - 1..y + 1).any { b ->
            (x - 1..x + 1).any { a -> a in 0 until others.width && b in 0 until others.height && Color.alpha(others.getPixel(a, b)) > 64 }
        }
        return (0 until own.height).sumOf { y ->
            (0 until own.width).count { x -> Color.alpha(own.getPixel(x, y)) > 128 && !near(x, y) }
        }
    }

    /** One paragraph for each list of texts. The second text of a paragraph is red. */
    private fun show(paragraphs: List<List<String>>) {
        val dp = activity.resources.displayMetrics.density
        root = BakeNativeRootView(activity)
        val place = FrameLayout.LayoutParams((280 * dp).toInt(), (520 * dp).toInt())
        place.leftMargin = (24 * dp).toInt()
        place.topMargin = (60 * dp).toInt()
        activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
        val list = paragraphs.joinToString(", ") { texts -> texts.joinToString(", ", "[", "]") { "'$it'" } }
        root.loadBundle(
            null,
            """
            var css = '.p { position: absolute; font-size: 44px; line-height: 52px; color: #000; } .red { color: #f00; }';
            if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
            function text(name, value) { var n = __bn.create(1); __bn.className(n, name); if (value) __bn.text(n, value); return n; }
            [$list].forEach(function (texts) {
                var p = text('p', texts.length === 1 ? texts[0] : '');
                if (texts.length === 2) {
                    __bn.insert(p, text('', texts[0]), null);
                    __bn.insert(p, text('red', texts[1]), null);
                }
                __bn.insert(__bn.root(), p, null);
            });
            __bn.commit();
            """.trimIndent().toByteArray(),
            280f, 520f,
        )
        root.hydrate()
    }
}
