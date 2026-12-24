package com.bakenative

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Shader
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.FrameMetrics
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.Window
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.zip.CRC32

private const val TAG = "TextColor"

/** How the paint of the texts gets its color. */
private enum class Form(val marker: Int) {
    /** As the host leaves it. */
    HOST(Color.RED),

    /** One opaque pixel for each color, as the host did before all colors shared one. */
    PIXEL_PER_COLOR(Color.GREEN),

    /** Skia sees the color and picks the edges for it. */
    NO_SHADER(Color.BLUE),
}

private class Row(val name: String, val color: Int, val background: Drawable, val text: String = "Hamburgefonstiv 0123", val lines: Int = 1)

/** Rows of texts at fixed places. A square in the corner has the color of the current form, so a capture knows its frame. */
private class TextPage(context: Context, private val rows: List<Row>, private val columns: Int) : ViewGroup(context) {
    private val density = resources.displayMetrics.density
    private val marker = View(context).also(::addView)
    private val backgrounds = rows.map { row -> View(context).also { it.background = row.background; addView(it) } }
    private val texts = rows.map { row ->
        List(columns) {
            BakeText(context).also { text ->
                text.applyText(row.text, row.color, 16f * density, 400, 0, 0)
                addView(text)
            }
        }
    }
    private val hostShaders = texts.map { row -> row.map { it.paint.shader } }
    private val pixels = rows.map { it.color or Color.BLACK }.distinct().associateWith {
        BitmapShader(Bitmap.createBitmap(intArrayOf(it), 1, 1, Bitmap.Config.ARGB_8888), Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
    }

    fun show(form: Form) {
        marker.setBackgroundColor(form.marker)
        texts.forEachIndexed { r, row ->
            row.forEachIndexed { c, text ->
                text.paint.shader = when (form) {
                    Form.HOST -> hostShaders[r][c]
                    Form.PIXEL_PER_COLOR -> pixels.getValue(rows[r].color or Color.BLACK)
                    Form.NO_SHADER -> null
                }
            }
        }
        drawTextsAgain()
    }

    fun showTexts(shown: Boolean) {
        marker.setBackgroundColor(if (shown) Form.HOST.marker else Color.MAGENTA)
        for (row in texts) for (text in row) text.visibility = if (shown) VISIBLE else INVISIBLE
    }

    fun drawTextsAgain() {
        for (row in texts) for (text in row) text.invalidate()
    }

    fun rowOnPage(index: Int) = backgrounds[index].run { Rect(left, top, right, bottom) }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        marker.layout(0, 0, MARKER, MARKER)
        var top = MARKER
        val width = (r - l) / columns
        rows.forEachIndexed { i, row ->
            val height = (24 * row.lines * density).toInt()
            backgrounds[i].layout(0, top, r - l, top + height)
            // A wrapped text gets a box that is too narrow for one line.
            val textWidth = if (row.lines > 1) (120 * density).toInt() else width
            texts[i].forEachIndexed { c, text -> text.applyFrame(c * width, top, c * width + textWidth, top + height) }
            top += height
        }
    }

    companion object {
        const val MARKER = 8
    }
}

/**
 * All text colors share one alpha-only pixel. On a device, through its GPU, that has to draw the same pixels as the one
 * pixel for each color before it, and cost no more time. Both forms are drawn by the same build, so nothing else differs.
 */
class TextColorDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val thread = HandlerThread("text color")
    private lateinit var handler: Handler

    @Before
    fun start() {
        thread.start()
        handler = Handler(thread.looper)
    }

    @After
    fun finish() {
        main { activity.finish() }
        thread.quitSafely()
    }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun open(rows: List<Row>, columns: Int): TextPage {
        lateinit var page: TextPage
        val laidOut = CountDownLatch(1)
        main {
            page = TextPage(activity, rows, columns)
            page.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> laidOut.countDown() }
            activity.setContentView(page)
        }
        assertTrue("SETUP: the page was laid out", laidOut.await(10, TimeUnit.SECONDS))
        return page
    }

    /** The page as it is on the screen, from the first frame whose corner has [marker]. */
    private fun capture(page: View, marker: Int): Bitmap {
        val at = IntArray(2)
        main { page.getLocationInWindow(at) }
        val bitmap = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888)
        val end = SystemClock.uptimeMillis() + 10_000
        var last = "no capture"
        while (SystemClock.uptimeMillis() < end) {
            val done = CountDownLatch(1)
            var result = -1
            val from = Rect(at[0], at[1], at[0] + page.width, at[1] + page.height)
            PixelCopy.request(activity.window, from, bitmap, { result = it; done.countDown() }, handler)
            assertTrue("SETUP: PixelCopy answered", done.await(10, TimeUnit.SECONDS))
            val corner = bitmap.getPixel(TextPage.MARKER / 2, TextPage.MARKER / 2)
            if (result == PixelCopy.SUCCESS && corner == marker) return bitmap
            last = "result $result, corner ${Integer.toHexString(corner)}"
            SystemClock.sleep(16)
        }
        throw AssertionError("SETUP: the frame with the corner ${Integer.toHexString(marker)} did not come: $last")
    }

    private fun Bitmap.row(at: Rect) = IntArray(at.width() * at.height()).also {
        getPixels(it, 0, at.width(), at.left, at.top, at.width(), at.height())
    }

    private fun different(a: IntArray, b: IntArray) = a.indices.count { a[it] != b[it] }

    private fun crc(pixels: IntArray): String {
        val bytes = ByteBuffer.allocate(pixels.size * 4)
        for (pixel in pixels) bytes.putInt(pixel)
        return java.lang.Long.toHexString(CRC32().apply { update(bytes.array()) }.value)
    }

    private fun save(name: String, bitmap: Bitmap) {
        val file = File(instrumentation.targetContext.getExternalFilesDir(null), "text-color-$name-api${Build.VERSION.SDK_INT}.png")
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        Log.i(TAG, "picture $file")
    }

    @Test
    fun everyColorHasTheSamePixels() {
        fun plain(color: Int) = ColorDrawable(color)
        val rows = listOf(
            Row("black", Color.BLACK, plain(Color.WHITE)),
            Row("very dark", 0xFF111111.toInt(), plain(Color.WHITE)),
            Row("middle", 0xFFC0392B.toInt(), plain(Color.WHITE)),
            Row("very light", 0xFFF5F5F5.toInt(), plain(Color.BLACK)),
            Row("white", Color.WHITE, plain(Color.BLACK)),
            Row("half transparent", 0x800000FF.toInt(), plain(Color.WHITE)),
            Row("half transparent white", 0x80FFFFFF.toInt(), plain(0xFF16A34A.toInt())),
            Row("emoji", Color.BLACK, plain(Color.WHITE), "\uD83D\uDE00 \uD83D\uDC4D ok"),
            Row("half transparent emoji", 0x80000000.toInt(), plain(Color.WHITE), "\uD83D\uDE00 \uD83D\uDC4D ok"),
            Row(
                "on a gradient", Color.WHITE,
                GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(Color.RED, Color.BLUE)),
            ),
            Row("wrapped", 0xFF2563EB.toInt(), plain(Color.WHITE), "A text that needs more than one line", lines = 3),
        )
        val page = open(rows, columns = 1)
        val pictures = Form.values().associateWith { form ->
            main { page.show(form) }
            capture(page, form.marker)
        }
        main { page.showTexts(false) }
        val empty = capture(page, Color.MAGENTA)
        save("host", pictures.getValue(Form.HOST))
        save("pixel-per-color", pictures.getValue(Form.PIXEL_PER_COLOR))

        val changed = ArrayList<String>()
        val seen = HashMap<String, Int>()
        rows.forEachIndexed { i, row ->
            val at = page.rowOnPage(i)
            val host = pictures.getValue(Form.HOST).row(at)
            val before = different(host, pictures.getValue(Form.PIXEL_PER_COLOR).row(at))
            val ink = different(host, empty.row(at))
            seen[row.name] = different(host, pictures.getValue(Form.NO_SHADER).row(at))
            // The sum is for the comparison of two builds on one device.
            Log.i(TAG, "api ${Build.VERSION.SDK_INT}, ${row.name}: crc ${crc(host)}, $ink pixels of text, $before differ from a pixel per color, ${seen[row.name]} from no shader")
            assertTrue("SETUP: ${row.name} is on the screen", ink > 100)
            if (before > 0) changed += "${row.name}: $before of $ink pixels"
        }
        // Without this, equal pixels could come from a device that ignores the color, or from a blind comparison.
        for (name in listOf("black", "white")) {
            assertTrue("SETUP: the edges of a $name text follow its color when there is no shader", seen.getValue(name) > 0)
        }
        assertEquals("texts that look different", emptyList<String>(), changed)
    }

    /** Milliseconds of the main thread's draw and the render thread's work, the middle one of [FRAMES] frames. */
    private fun drawTime(page: TextPage, form: Form): Double {
        val times = Collections.synchronizedList(ArrayList<Long>())
        val listener = Window.OnFrameMetricsAvailableListener { _, m, _ ->
            times += m.getMetric(FrameMetrics.DRAW_DURATION) + m.getMetric(FrameMetrics.SYNC_DURATION) +
                m.getMetric(FrameMetrics.COMMAND_ISSUE_DURATION)
        }
        val done = CountDownLatch(1)
        main {
            page.show(form)
            var frame = 0
            val clock = Choreographer.getInstance()
            lateinit var next: Choreographer.FrameCallback
            next = Choreographer.FrameCallback {
                // The first frames still have what the change of the form costs.
                if (frame == WARM_FRAMES) activity.window.addOnFrameMetricsAvailableListener(listener, handler)
                page.drawTextsAgain()
                if (++frame < WARM_FRAMES + FRAMES) clock.postFrameCallback(next) else done.countDown()
            }
            clock.postFrameCallback(next)
        }
        assertTrue("SETUP: the frames came", done.await(60, TimeUnit.SECONDS))
        SystemClock.sleep(100)
        main { activity.window.removeOnFrameMetricsAvailableListener(listener) }
        val sorted = synchronized(times) { times.sorted() }
        assertTrue("SETUP: only ${sorted.size} of $FRAMES frames were measured", sorted.size >= FRAMES * 3 / 4)
        return sorted[sorted.size / 2] / 1e6
    }

    /** At most 3 % more time for a page of plain texts. Each round is host, before, before, host, so a slow drift cancels out. */
    @Test
    fun aPageOfPlainTextsTakesNoLongerToDraw() {
        val colors = List(20) { Color.rgb(12 * it, 80, 240 - 12 * it) }
        val page = open(colors.map { Row("text", it, ColorDrawable(Color.WHITE), "Plain text") }, columns = 4)
        drawTime(page, Form.HOST)
        drawTime(page, Form.PIXEL_PER_COLOR)
        val change = ArrayList<Double>()
        val noise = ArrayList<Double>()
        repeat(ROUNDS) {
            val host1 = drawTime(page, Form.HOST)
            val before1 = drawTime(page, Form.PIXEL_PER_COLOR)
            val before2 = drawTime(page, Form.PIXEL_PER_COLOR)
            val host2 = drawTime(page, Form.HOST)
            change += (host1 + host2) / (before1 + before2)
            // The same split without a change of the form: what this device can tell apart.
            noise += (host1 + before1) / (host2 + before2)
            Log.i(TAG, "api ${Build.VERSION.SDK_INT}, round $it: host $host1 $host2 ms, a pixel per color $before1 $before2 ms")
        }
        change.sort()
        noise.sort()
        // With 20 rounds the middle value lies between the 6th and the 15th in 95.9 % of all runs.
        val low = change[5]
        val high = change[14]
        val result = "host / a pixel per color: ${(change[9] + change[10]) / 2}, 95.9 % between $low and $high; " +
            "the same form twice: between ${noise[5]} and ${noise[14]}"
        Log.i(TAG, "api ${Build.VERSION.SDK_INT}, draw time, $result")
        assertTrue("SLOWER by more than 3 %: $result", low <= 1.03)
        assertTrue("NO ANSWER, this device is too uneven for 3 %: $result", high <= 1.03)
    }

    private companion object {
        const val ROUNDS = 20
        const val WARM_FRAMES = 10
        const val FRAMES = 30
    }
}
