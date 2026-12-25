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

    /** Two paragraphs for each word: in one color, and with its second part in red. */
    @Test
    fun aColorAloneMovesNoLetter() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
        val words = listOf("A" to "V", "T" to "o", "L" to "T", "P" to ".", "x " to "T")
        read { show(words) }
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

    private fun show(words: List<Pair<String, String>>) {
        val dp = activity.resources.displayMetrics.density
        root = BakeNativeRootView(activity)
        val place = FrameLayout.LayoutParams((280 * dp).toInt(), (520 * dp).toInt())
        place.leftMargin = (24 * dp).toInt()
        place.topMargin = (60 * dp).toInt()
        activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
        val list = words.joinToString(", ") { (a, b) -> "['$a', '$b']" }
        root.loadBundle(
            null,
            """
            var css = '.p { position: absolute; font-size: 44px; line-height: 52px; color: #000; } .red { color: #f00; }';
            if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
            function text(name, value) { var n = __bn.create(1); __bn.className(n, name); if (value) __bn.text(n, value); return n; }
            [$list].forEach(function (word) {
                __bn.insert(__bn.root(), text('p', word[0] + word[1]), null);
                var p = text('p');
                __bn.insert(p, text('', word[0]), null);
                __bn.insert(p, text('red', word[1]), null);
                __bn.insert(__bn.root(), p, null);
            });
            __bn.commit();
            """.trimIndent().toByteArray(),
            280f, 520f,
        )
        root.hydrate()
    }
}
