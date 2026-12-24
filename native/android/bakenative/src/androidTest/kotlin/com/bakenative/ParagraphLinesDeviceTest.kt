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
import java.io.File
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A mounted `<Text>` with a `<Text>` inside is drawn with the lines the core made room for. Chromium 159 draws "HHHH HH"
 * and ".H HHHH" in 205 px and cuts nothing, at 1, 2, 2.625 and 3 device pixels per px. Android's own rules keep ".H" with
 * the word before it, which takes three lines. The root is smaller than the window and not at its corner. Needs the JNI
 * libraries.
 */
class ParagraphLinesDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val file = File(instrumentation.targetContext.cacheDir, "paragraph-lines.ttf")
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
    fun close() = read {
        BakeNativeRootView.setDefaultFontFamily(null)
        activity.finish()
    }

    /** The first and the last column with ink in each half of [height], px. */
    private fun ink(width: Int, height: Int, draw: (Canvas) -> Unit): List<Pair<Int, Int>?> {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        draw(Canvas(bitmap))
        return listOf(0 until height / 2, height / 2 until height).map { rows ->
            val columns = (0 until width).filter { x -> rows.any { Color.alpha(bitmap.getPixel(x, it)) > 64 } }
            if (columns.isEmpty()) null else columns.first() to columns.last()
        }
    }

    @Test
    fun aClampOfTwoLinesLosesNoWord() {
        instrumentation.context.assets.open("BakeParitySans-Regular.ttf").use { from -> file.outputStream().use(from::copyTo) }
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
        read {
            BakeNativeRootView.registerFont("Paragraph lines", file)
            BakeNativeRootView.setDefaultFontFamily("Paragraph lines")
            show("display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;")
        }
        SystemClock.sleep(500)
        read {
            val dp = activity.resources.displayMetrics.density
            val text = texts(root).single()
            assertEquals("SETUP: the text", "HHHH HH .H HHHH", text.textValue)
            assertTrue("SETUP: the core made room for two lines, ${text.height} px", abs(text.height - 96 * dp) <= 1f)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply {
                typeface = BakeTypefaceCache.get(400, false)
                textSize = 40 * dp
            }
            val want = ink(text.width, text.height) { canvas ->
                canvas.drawText("HHHH HH", 0f, 40 * dp, paint)
                canvas.drawText(".H HHHH", 0f, 88 * dp, paint)
            }
            val got = ink(text.width, text.height, text::draw)
            val same = want.zip(got).all { (w, g) ->
                w != null && g != null && abs(w.first - g.first) <= 1 && abs(w.second - g.second) <= 1
            }
            assertTrue("ink of the two lines $got px, of \"HHHH HH\" and \".H HHHH\" $want px", same)
        }
    }

    /** PROBE, not for main. The same paragraph from Android's layout (no clamp) and from the core's pieces (a clamp that cuts nothing). */
    @Test
    fun probeTheSameParagraphWithAndWithoutAClamp() {
        instrumentation.context.assets.open("BakeParitySans-Regular.ttf").use { from -> file.outputStream().use(from::copyTo) }
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
        read {
            BakeNativeRootView.registerFont("Paragraph lines", file)
            BakeNativeRootView.setDefaultFontFamily("Paragraph lines")
        }
        val clamp = "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6;"
        val latin = listOf("HH HH ", "HHH HHH")
        val different = mutableListOf<String>()
        for ((name, css, words) in listOf(
            Triple("plain", "", latin),
            Triple("letter-spacing", "letter-spacing: 4px;", latin),
            Triple("underline", "text-decoration: underline;", latin),
            Triple("line-through", "text-decoration: line-through;", latin),
            Triple("text-shadow", "text-shadow: 0 6px 0 blue;", latin),
            Triple("right-to-left", "direction: rtl;", listOf("אחת שתיים ", "שלוש ארבע")),
            Triple("line height of twice the font", "line-height: 80px;", latin),
        )) {
            val lineHeight = if ("line-height" in css) 80 else 48
            val (free, clamped) = listOf("", clamp).map { more ->
                read { show(css + more, words) }
                SystemClock.sleep(500)
                read { texts(root).single().let { boxes(it.width, it.height, lineHeight, it::draw) } }
            }
            println("PROBE same-look $name: left, top, right, bottom of each line; no clamp $free, clamp $clamped")
            val limit = 0.5f * activity.resources.displayMetrics.density
            val same = free.size == clamped.size &&
                free.zip(clamped).all { (a, b) -> a.zip(b).all { (x, y) -> abs(x - y) <= limit } }
            if (!same) different += "$name: no clamp $free, clamp $clamped"
        }
        assertTrue(different.joinToString("\n"), different.isEmpty())
    }

    /** The ink of each line of [lineHeight] px: left, top in the line, right, bottom in the line. */
    private fun boxes(width: Int, height: Int, lineHeight: Int, draw: (Canvas) -> Unit): List<List<Int>> {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        draw(Canvas(bitmap))
        val step = lineHeight * activity.resources.displayMetrics.density
        return (0 until Math.round(height / step)).map { line ->
            val top = Math.round(line * step)
            val rows = (top until minOf(Math.round(top + step), height)).filter { y ->
                (0 until width).any { Color.alpha(bitmap.getPixel(it, y)) > 64 }
            }
            val columns = (0 until width).filter { x -> rows.any { Color.alpha(bitmap.getPixel(x, it)) > 64 } }
            if (rows.isEmpty()) emptyList() else listOf(columns.first(), rows.first() - top, columns.last(), rows.last() - top)
        }
    }

    private fun show(css: String, words: List<String> = listOf("HHHH ", "HH .H HHHH")) {
        val dp = activity.resources.displayMetrics.density
        root = BakeNativeRootView(activity)
        val place = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
        place.leftMargin = (24 * dp).toInt()
        place.topMargin = (120 * dp).toInt()
        activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
        root.loadBundle(
            null,
            """
            var css = '.p { font-size: 40px; line-height: 48px; width: 205px; overflow: hidden; color: #000; $css } .red { color: #f00; }';
            if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
            function text(name, value) { var n = __bn.create(1); __bn.className(n, name); if (value) __bn.text(n, value); return n; }
            var p = text('p');
            __bn.insert(p, text('', '${words[0]}'), null);
            __bn.insert(p, text('red', '${words[1]}'), null);
            __bn.insert(__bn.root(), p, null);
            __bn.commit();
            """.trimIndent().toByteArray(),
            280f, 160f,
        )
        root.hydrate()
    }
}
