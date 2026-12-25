package com.bakenative

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.text.TextPaint
import android.util.Log
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.round
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val TAG = "OneLineLabel"

/** Who draws the labels. The corner of the page has its color, so a capture knows its frame. */
private enum class Pen(val marker: Int) {
    /** The view of the app: letters of 64 times the size, on a canvas that is 64 times smaller. */
    HOST(Color.RED),

    /** `Canvas.drawText` at the size of the screen. */
    ANDROID(Color.GREEN),

    /** The calibration: as the host, on a canvas that is only 63 times smaller. */
    WRONG_SCALE(Color.BLUE),
}

private class Label(
    val name: String,
    val text: String,
    val centered: Boolean = false,
    val spacingDp: Float = 0f,
    val shadow: Boolean = false,
)

private const val SIZE_DP = 16
private const val ROW_DP = 28
private const val SIDE_DP = 8
private const val MARKER = 8

private const val SHADOW_X = 6f
private const val SHADOW_Y = 4f

/** One label at a fixed place, by the pen of the page. */
private class LabelView(context: Context, private val label: Label) : ViewGroup(context) {
    private val density = resources.displayMetrics.density
    private val spacing = label.spacingDp * density
    val host = BakeText(context).also {
        // As a host does it: from Android 10 on the measured line is kept and drawn.
        it.measuredLines = BakeTextLines()
        it.applyText(
            str = label.text, argb = Color.BLACK, fontSizePx = SIZE_DP * density, weight = 400, maxLines = 1,
            textAlign = if (label.centered) 1 else 0, letterSpacingPx = spacing,
        )
        if (label.shadow) it.textShadows = listOf(BakeTextShadow(SHADOW_X, SHADOW_Y, 0f, Color.RED))
        addView(it)
    }
    private val paint = TextPaint(host.paint)
    private val large = TextPaint(paint).apply { textSize *= 64 }
    var onHardware = false
        private set
    var pen = Pen.HOST
        set(value) {
            field = value
            host.visibility = if (value == Pen.HOST) VISIBLE else INVISIBLE
            invalidate()
        }

    init {
        setWillNotDraw(false)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = host.applyFrame(0, 0, r - l, b - t)

    private fun advance(piece: String): Float =
        paint.getRunAdvance(piece, 0, piece.length, 0, piece.length, false, piece.length)

    // Android 9 moves every later word of a drawn text to a whole pixel. So each word is drawn alone, at its place.
    private val pieces = Regex(" |[^ ]+").findAll(label.text).map { it.value }.toList()

    override fun onDraw(canvas: Canvas) {
        onHardware = canvas.isHardwareAccelerated
        if (pen == Pen.HOST) return
        val width = pieces.sumOf { advance(it).toDouble() }.toFloat()
        // Before Android 15, drawText puts half of the letter spacing before a letter. In CSS all of it is behind.
        val before = if (Build.VERSION.SDK_INT < 35) spacing / 2 else 0f
        val x = (if (label.centered) (this.width - width) / 2 else 0f) - before
        val y = round(-paint.fontMetrics.ascent)
        if (label.shadow) draw(canvas, x + SHADOW_X, y + SHADOW_Y, Color.RED)
        draw(canvas, x, y, Color.BLACK)
    }

    private fun draw(canvas: Canvas, x: Float, y: Float, color: Int) {
        paint.color = color
        large.color = color
        if (pen == Pen.WRONG_SCALE) {
            canvas.save()
            canvas.translate(x, y)
            canvas.scale(1f / 63, 1f / 63)
            canvas.drawText(label.text, 0f, 0f, large)
            canvas.restore()
            return
        }
        var at = x
        for (piece in pieces) {
            if (piece != " ") canvas.drawText(piece, at, y, paint)
            at += advance(piece)
        }
    }
}

private class LabelPage(context: Context, labels: List<Label>) : ViewGroup(context) {
    private val density = resources.displayMetrics.density
    private val marker = View(context).also(::addView)
    val views = labels.map { label -> LabelView(context, label).also(::addView) }

    fun show(pen: Pen) {
        marker.setBackgroundColor(pen.marker)
        for (view in views) view.pen = pen
    }

    fun row(index: Int) = views[index].run { Rect(0, top, this@LabelPage.width, bottom) }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        marker.layout(0, 0, MARKER, MARKER)
        val side = (SIDE_DP * density).toInt()
        val height = (ROW_DP * density).toInt()
        views.forEachIndexed { i, view ->
            view.layout(side, MARKER + i * height, r - l - side, MARKER + (i + 1) * height)
        }
    }
}

/** Counts the changes of its size: a drawing makes two, to the size of the letters and back. */
private class SizeCounter(from: TextPaint) : TextPaint(from) {
    @Volatile var changes = 0
        private set

    override fun setTextSize(size: Float) {
        changes++
        super.setTextSize(size)
    }
}

/** The first and last column and row with ink, and how many pixels have a color of their own. */
private data class Ink(val left: Int, val right: Int, val top: Int, val bottom: Int, val colored: Int)

/**
 * A text of one line is drawn with letters of 64 times its size on a canvas that is 64 times smaller. On the screen,
 * through the GPU, it has to look as if Android had drawn it at its own size (#514).
 */
class OneLineLabelDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val thread = HandlerThread("one line label")
    private lateinit var handler: Handler

    private val labels = listOf(
        Label("Latin", "Save 12 files today"),
        Label("Latin, centered", "Save 12 files today", centered = true),
        Label("Korean", "오늘 파일을 저장했어요"),
        Label("Korean, centered", "오늘 파일을 저장했어요", centered = true),
        Label("emoji", "Done \uD83D\uDC4D for today"),
        Label("emoji, centered", "Done \uD83D\uDC4D for today", centered = true),
        Label("shadow", "Save 12 files today", shadow = true),
        Label("letter-spacing", "Save 12 files today", spacingDp = 1f),
        Label("letter-spacing, centered", "Save 12 files today", spacingDp = 1f, centered = true),
    )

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

    private fun open(): LabelPage {
        lateinit var page: LabelPage
        val laidOut = CountDownLatch(1)
        main {
            page = LabelPage(activity, labels)
            page.setBackgroundColor(Color.WHITE)
            page.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> laidOut.countDown() }
            activity.setContentView(page)
        }
        assertTrue("SETUP: the page was laid out", laidOut.await(10, TimeUnit.SECONDS))
        return page
    }

    /** The page as it is on the screen, from the first frame whose corner has the color of [pen]. */
    private fun capture(page: LabelPage, pen: Pen): Bitmap {
        val at = IntArray(2)
        main {
            page.show(pen)
            page.getLocationInWindow(at)
        }
        val bitmap = Bitmap.createBitmap(page.width, page.height, Bitmap.Config.ARGB_8888)
        val from = Rect(at[0], at[1], at[0] + page.width, at[1] + page.height)
        val end = SystemClock.uptimeMillis() + 10_000
        var last = "no capture"
        while (SystemClock.uptimeMillis() < end) {
            val done = CountDownLatch(1)
            var result = -1
            PixelCopy.request(activity.window, from, bitmap, { result = it; done.countDown() }, handler)
            assertTrue("SETUP: PixelCopy answered", done.await(10, TimeUnit.SECONDS))
            val corner = bitmap.getPixel(MARKER / 2, MARKER / 2)
            if (result == PixelCopy.SUCCESS && corner == pen.marker) return bitmap
            last = "result $result, corner ${Integer.toHexString(corner)}"
            SystemClock.sleep(16)
        }
        throw AssertionError("SETUP: the frame of $pen did not come: $last")
    }

    /** Ink is a pixel with a channel that is at least half dark: black, the red shadow, and the yellow emoji too. */
    private fun ink(picture: Bitmap, row: Rect, name: String): Ink {
        val pixels = IntArray(row.width() * row.height())
        picture.getPixels(pixels, 0, row.width(), row.left, row.top, row.width(), row.height())
        val dark = pixels.indices.filter { i ->
            minOf(Color.red(pixels[i]), Color.green(pixels[i]), Color.blue(pixels[i])) < 128
        }
        assertTrue("SETUP: $name is on the screen", dark.size > 100)
        val columns = dark.map { it % row.width() }
        val rows = dark.map { it / row.width() }
        val colored = dark.count { abs(Color.red(pixels[it]) - Color.blue(pixels[it])) > 64 }
        return Ink(columns.min(), columns.max(), rows.min(), rows.max(), colored)
    }

    /** The labels that [pen] draws in another place or size than Android does, each with both inks. */
    private fun wrong(pen: Pen): List<String> {
        val page = open()
        val drawn = capture(page, pen)
        if (pen == Pen.HOST) {
            for ((i, view) in page.views.withIndex()) {
                assertTrue("SETUP: ${labels[i].name} is drawn as one line", view.host.canUseDirectSingleLine)
                val keeps = Build.VERSION.SDK_INT >= 29
                assertEquals("SETUP: ${labels[i].name} keeps its line", keeps, view.host.directLine != null)
            }
        }
        val android = capture(page, Pen.ANDROID)
        assertTrue("SETUP: the page is drawn by the GPU", page.views.all { it.onHardware })
        return labels.indices.mapNotNull { i ->
            val name = labels[i].name
            val seen = ink(drawn, page.row(i), name)
            val exact = ink(android, page.row(i), name)
            Log.i(TAG, "api ${Build.VERSION.SDK_INT}, $name: $pen $seen, Android $exact")
            val same = abs(seen.left - exact.left) <= 1 && abs(seen.right - exact.right) <= 1 &&
                seen.top == exact.top && seen.bottom == exact.bottom &&
                // An emoji keeps its colors. Its edge may have some pixels more or less.
                abs(seen.colored - exact.colored) * 10 <= exact.colored
            if (same) null else "$name: $seen, Android $exact"
        }
    }

    /** Waits for [frames] frames of the page. A view that did not change is not drawn in them. */
    private fun frames(page: LabelPage, frames: Int) {
        val drawn = CountDownLatch(frames)
        val listener = android.view.ViewTreeObserver.OnDrawListener { drawn.countDown() }
        main { page.viewTreeObserver.addOnDrawListener(listener) }
        repeat(frames * 4) {
            // Only the page itself changes, so a frame comes.
            main { page.invalidate() }
            SystemClock.sleep(32)
        }
        assertTrue("SETUP: $frames frames came", drawn.await(10, TimeUnit.SECONDS))
        main { page.viewTreeObserver.removeOnDrawListener(listener) }
    }

    /** The label keeps its recorded drawing, so its letters cost nothing while it moves. */
    @Test
    fun aLabelThatIsOnlyMovedOrScrolledIsNotDrawnAgain() {
        val page = open()
        capture(page, Pen.HOST)
        val label = page.views.first().host
        val paint = SizeCounter(label.paint)
        main {
            BakeText::class.java.getDeclaredField("paint").apply { isAccessible = true }.set(label, paint)
            label.invalidate()
        }
        frames(page, 2)
        assertEquals("SETUP: the drawing after a change is seen", 2, paint.changes)
        assertTrue("SETUP: the page is drawn by the GPU", page.views.first().onHardware)
        val moves = listOf<Pair<String, () -> Unit>>(
            "a frame at another place" to { label.applyFrame(5, 3, label.width + 5, label.height + 3) },
            "a scrolled page" to { page.scrollTo(0, 10) },
            "a transform" to { label.translationX = 7f },
        )
        for ((name, move) in moves) {
            main(move)
            frames(page, 2)
            assertEquals("changes of the size after $name", 2, paint.changes)
        }
        main { label.invalidate() }
        frames(page, 2)
        assertEquals("SETUP: a second drawing is seen", 4, paint.changes)
    }

    @Test
    fun aLabelLooksAsAndroidDrawsItAtItsOwnSize() = assertEquals(emptyList<String>(), wrong(Pen.HOST))

    @Test
    fun aCanvasThatIsOnly63TimesSmallerIsSeenInEachLabel() =
        assertEquals(labels.map { it.name }, wrong(Pen.WRONG_SCALE).map { it.substringBefore(": Ink") })
}
