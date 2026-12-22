package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Typeface
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.LineHeightSpan
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.FloatQuad
import com.sun.management.ThreadMXBean
import java.io.File
import java.lang.management.ManagementFactory
import kotlin.random.Random
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * CSS Overflow 3 §3: `overflow: hidden` cuts text at the padding edge, along its curve, so text
 * may run into the padding. A clipped drawing is the `overflow: visible` drawing seen through the
 * padding box.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextOverflowClipTest {
    private class Sides(val top: Float, val right: Float, val bottom: Float, val left: Float)

    private class Case(
        val name: String,
        val text: String,
        val maxLines: Int = 0,
        val direction: Int = 0,
        val textAlign: Int = 0,
        val mixed: Boolean = false,
        val textOverflow: Int = 0,
        val fallback: Boolean = false,
    )

    private val padding = Sides(10f, 24f, 14f, 18f)
    /** Room below a clamped text for more than one line. */
    private val tallPadding = Sides(10f, 24f, 54f, 18f)
    private val noBorder = Sides(0f, 0f, 0f, 0f)
    private val fourBorders = Sides(2f, 14f, 10f, 6f)
    private val words = "HMHMHMHMHMHMHM HMHM HMHM HMHM HMHM HMHM HMHM HMHM"
    private val oneLine = Case("one line", "HMHMHMHMHMHMHMHMHMHM", maxLines = 1)
    private val cases = listOf(
        oneLine,
        Case("one line, right to left", "HMHMHMHMHMHMHMHMHMHM", maxLines = 1, direction = 1),
        Case("lines", words),
        Case("lines, justified", words, textAlign = 3),
        Case("lines, right to left", words, direction = 1),
        Case("lines, mixed runs", words, mixed = true),
        Case("lines, mixed runs, right to left", words, direction = 1, mixed = true),
    )

    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", font)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() {
        BakeTypefaceCache.setDefaultFamily(null)
    }

    private fun text(c: Case, clip: Boolean, border: Sides, radius: Float, height: Int = H, padding: Sides = this.padding): BakeText {
        val tv = BakeText(RuntimeEnvironment.getApplication())
        val widest = maxOf(border.top, border.right, border.bottom, border.left)
        // A transparent border: only text can leave ink.
        tv.applyVisual(
            bgArgb = 0, rTL = radius, rTR = radius, rBR = radius, rBL = radius,
            borderWidthPx = widest, borderArgb = 0, opacity = 1f, overflowClip = clip, elevationPx = 0f,
        )
        tv.applyBorderWidths(border.top, border.right, border.bottom, border.left)
        val x = { side: Float -> (radius - side).coerceAtLeast(0f) }
        tv.box.applyResolved(
            DecodedPaint(
                radiusY = FloatQuad(radius, radius, radius, radius),
                contour = floatArrayOf(
                    x(border.left), x(border.top), x(border.right), x(border.top),
                    x(border.right), x(border.bottom), x(border.left), x(border.bottom),
                ),
                unequal = true,
            ),
            1f,
        )
        tv.applyText(
            str = c.text, argb = Color.BLACK, fontSizePx = 20f, weight = 400, maxLines = c.maxLines,
            textAlign = c.textAlign, textOverflow = c.textOverflow, direction = c.direction, lineHeightPx = 24f,
            insetTopPx = border.top + padding.top, insetRightPx = border.right + padding.right,
            insetBottomPx = border.bottom + padding.bottom, insetLeftPx = border.left + padding.left,
        )
        if (c.mixed) {
            tv.styledText = SpannableString(c.text).apply {
                setSpan(ForegroundColorSpan(Color.BLUE), 0, 6, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                setSpan(LineHeightSpan.Standard(24), 0, length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
            }
            tv.layoutDirty = true
        }
        if (c.fallback) {
            // A second, wider font for the end of the text, as a fallback list resolves it.
            tv.resolvedRuns = listOf(
                BakeFontRun(0, 4, tv.paint.typeface),
                BakeFontRun(4, c.text.length, Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)),
            )
            tv.layoutDirty = true
        }
        tv.applyFrame(0, 0, W, height)
        return tv
    }

    /** The view with [MARGIN] px around it, so ink outside its box is seen too. */
    private fun draw(tv: BakeText, height: Int = H): Bitmap {
        val bmp = Bitmap.createBitmap(W + 2 * MARGIN, height + 2 * MARGIN, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        val canvas = Canvas(bmp)
        canvas.translate(MARGIN.toFloat(), MARGIN.toFloat())
        tv.draw(canvas)
        return bmp
    }

    /** How far (px) the centre of box pixel (x, y) is inside the padding box; negative outside. */
    private fun depth(x: Int, y: Int, b: Sides, radius: Float, height: Int): Float {
        val px = x + 0.5f
        val py = y + 0.5f
        val l = px - b.left
        val r = W - b.right - px
        val t = py - b.top
        val m = height - b.bottom - py
        val edge = minOf(minOf(l, r), minOf(t, m))
        val rx = (radius - if (l < r) b.left else b.right).coerceAtLeast(0f)
        val ry = (radius - if (t < m) b.top else b.bottom).coerceAtLeast(0f)
        val dx = rx - minOf(l, r)
        val dy = ry - minOf(t, m)
        if (rx <= 0f || ry <= 0f || dx <= 0f || dy <= 0f) return edge
        val at = kotlin.math.hypot(dx / rx, dy / ry)
        return minOf(edge, (1f - at) * minOf(rx, ry))
    }

    /** What is wrong with the clipped drawing of [c], or null. */
    private fun problem(c: Case, border: Sides, radius: Float, padding: Sides, height: Int): String? {
        val visible = draw(text(c, clip = false, border, radius, height, padding), height)
        val clipped = draw(text(c, clip = true, border, radius, height, padding), height)
        var inPadding = 0
        var cut = 0
        var corner = 0
        var wrong = 0
        var first = ""
        for (by in 0 until visible.height) for (bx in 0 until visible.width) {
            val x = bx - MARGIN
            val y = by - MARGIN
            val free = visible.getPixel(bx, by)
            val got = clipped.getPixel(bx, by)
            val d = depth(x, y, border, radius, height)
            // A curve covers part of the pixels it crosses.
            if (radius > 0f && kotlin.math.abs(d) < 1.5f) continue
            val ink = Color.green(free) < 128
            val inContent = x >= border.left + padding.left && x < W - border.right - padding.right &&
                y >= border.top + padding.top && y < height - border.bottom - padding.bottom
            if (ink && d > 0f && !inContent) inPadding++
            if (ink && d < 0f) cut++
            if (ink && d < 0f && depth(x, y, border, 0f, height) > 0f) corner++
            val want = if (d > 0f) free else Color.WHITE
            if (kotlin.math.abs(Color.green(want) - Color.green(got)) > 24) {
                if (wrong++ == 0) first = "($x,$y) is ${Integer.toHexString(got)}, not ${Integer.toHexString(want)}"
            }
        }
        val label = "${c.name}, radius $radius, borders ${border.top}/${border.right}/${border.bottom}/${border.left}"
        assertTrue("$label: the text must reach the padding ($inPadding px) and pass it ($cut px)", inPadding > 20 && cut > 20)
        if (radius > 0f) assertTrue("$label: the text must reach a corner ($corner px)", corner > 0)
        return if (wrong == 0) null else "$label: $wrong px differ from the visible text inside the padding box, first $first"
    }

    private fun check(border: Sides, radius: Float = 0f, padding: Sides = this.padding, height: Int = H, cases: List<Case> = this.cases) =
        assertEquals("", cases.mapNotNull { problem(it, border, radius, padding, height) }.joinToString("\n"))

    @Test
    fun hiddenTextIsCutAtThePaddingEdge() = check(noBorder)

    @Test
    fun hiddenTextIsCutInsideFourDifferentBorders() = check(fourBorders)

    @Test
    fun hiddenTextIsCutAlongTheCurvedPaddingEdge() {
        val beside = Sides(2f, 24f, 8f, 2f)
        val narrow = Sides(2f, 2f, 8f, 2f)
        val thin = Sides(2f, 5f, 3f, 1f)
        val (single, wrapped) = cases.partition { it.maxLines == 1 }
        // One line fills a low box, so its ends reach the corners.
        check(noBorder, 10f, beside, 21, single)
        check(thin, 12f, beside, 26, single)
        check(noBorder, 24f, narrow, H, wrapped)
        check(thin, 30f, narrow, H, wrapped)
    }

    /** No line after the last one a clamp allows may show in the padding below it. */
    @Test
    fun aClampedTextLeavesTheBottomPaddingEmpty() {
        val problems = mutableListOf<String>()
        for (overflow in 0..1) for (clip in listOf(true, false)) {
            for (c in cases.drop(2)) {
                val clamped = Case(c.name, c.text, 2, c.direction, c.textAlign, c.mixed, overflow)
                val height = 10 + 2 * 24 + 54
                val bmp = draw(text(clamped, clip, noBorder, 0f, height, tallPadding), height)
                var second = 0
                var below = 0
                for (y in 0 until bmp.height) for (x in 0 until bmp.width) {
                    if (Color.green(bmp.getPixel(x, y)) >= 128) continue
                    val line = y - MARGIN - 10
                    if (line in 24 until 48) second++
                    if (line >= 53) below++
                }
                val label = "${c.name}, textOverflow $overflow, clip $clip"
                assertTrue("$label: the second line shows ($second px)", second > 20)
                if (below > 0) problems += "$label: $below px of ink below the last allowed line"
            }
        }
        assertEquals("", problems.joinToString("\n"))
    }

    /** The clamp must fit in the fonts that draw it, not only in the first one of a fallback list. */
    @Test
    fun aClampOverTwoFontsKeepsItsEllipsisOnTheLastLine() {
        val height = 10 + 2 * 24 + 54
        val leaks = (0 until 200).filter { seed ->
            val random = Random(seed)
            val words = List(14) { "il".repeat(random.nextInt(1, 4)) }.joinToString(" ")
            val case = Case("two fonts", words, 2, direction = seed % 2, textOverflow = 1, fallback = true)
            val bmp = draw(text(case, clip = true, noBorder, 0f, height, tallPadding), height)
            (MARGIN + 63 until bmp.height).any { y -> (0 until bmp.width).any { x -> Color.green(bmp.getPixel(x, y)) < 128 } }
        }
        assertEquals("texts with ink below the last allowed line", emptyList<Int>(), leaks)
    }

    /** A box without a radius is cut by a rectangle: no path, and no bytes beyond `clipRect` itself. */
    @Test
    fun aSquareBoxIsCutWithoutAllocating() {
        val tv = text(oneLine, clip = true, fourBorders, 0f)
        val canvas = Canvas(Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888))
        val bean = ManagementFactory.getThreadMXBean() as ThreadMXBean
        fun bytes(clip: () -> Unit): Long {
            repeat(20_000) { clip() }
            val before = bean.getThreadAllocatedBytes(Thread.currentThread().id)
            repeat(1_000) { clip() }
            return (bean.getThreadAllocatedBytes(Thread.currentThread().id) - before) / 1_000
        }
        val plain = bytes { canvas.clipRect(6f, 2f, W - 14f, H - 10f) }
        assertEquals("bytes per clip beyond clipRect", plain, bytes { tv.box.clipToPaddingBox(canvas, W.toFloat(), H.toFloat()) })
    }

    private companion object {
        const val W = 150
        const val H = 90
        const val MARGIN = 40
    }
}
