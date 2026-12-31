package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.FloatQuad
import com.bakenative.batch.HostNodeKind
import java.util.Random
import kotlin.math.floor
import kotlin.math.roundToInt
import kotlin.math.roundToLong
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
 * A label in a box that is as wide as its text stays on one line, wherever the box is: far down or far to the right in
 * the page, beside boxes with parts of a pixel, and with paddings that are no whole pixel. Such a box has no room to
 * spare. A width that is two steps of 1/64 device px too small breaks the label, so nothing on the way from the
 * measured width to the drawn line may lose that much.
 *
 * The frame and the insets are calculated as the core does it, see [sent]. That the core itself loses nothing is a test
 * of its own, `text_own_width.rs` in `bake-core`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LabelInItsOwnBoxTest {
    private val densities = listOf(160 to 1f, 200 to 1.25f, 320 to 2f, 420 to 2.625f, 480 to 3f)
    private val places = listOf(0.0, 1_000.0, 16_000.0, 100_000.0, 1_000_000.0)

    /** Of a padding, a gap or a sibling, in dp. */
    private val parts = listOf(0f, 1f / 3f, 0.7f, 8f)

    private val labels = Random(1112).let { random ->
        val letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!%"
        List(1_000) {
            (0..1 + random.nextInt(3)).joinToString(" ") {
                (0..random.nextInt(9)).map { letters[random.nextInt(letters.length)] }.joinToString("")
            }
        }
    }

    @Before
    fun benchFont() {
        val file = repositoryFile("packages/core/fonts/Geist-Variable.ttf")
        BakeTypefaceCache.registerFont(file.name, file)
        BakeTypefaceCache.setDefaultFamily(file.name)
    }

    @After
    fun systemFont() = BakeTypefaceCache.setDefaultFamily(null)

    /** `x`, width, left and right inset in dp, as the host gets them. */
    private class Sent(val x: Float, val width: Float, val left: Float, val right: Float)

    /**
     * What the core sends for a content of [contentPx] behind [placeDp] and [beforeDp]. A place is an `f32` in device px
     * (`place.rs`), a length is cut to 1/64 device px (`device_grid.rs`), the frame is on whole pixels, and the insets
     * lead back to the exact box (`snap.rs`, `host_apply.rs`).
     */
    private fun sent(density: Float, contentPx: Float, placeDp: Double, beforeDp: Float, padLeft: Float, padRight: Float): Sent {
        val scale = density.toDouble()
        fun cut(dp: Float) = floor(dp * scale * 64 + 1e-6) / 64
        fun grid(dp: Double) = (dp * scale * 64).roundToLong() / 64.0
        fun edge(dp: Double) = floor(grid(dp) + 0.5)
        fun snap(dp: Double) = edge(dp).toFloat() / density
        val place = ((placeDp * scale).toFloat() + cut(beforeDp)).toFloat() / scale
        val width = ((contentPx + cut(padLeft) + cut(padRight)).toFloat() / scale).toFloat()
        val before = grid(place) - edge(place)
        val after = edge(place + width) - edge(place) - before - grid(width.toDouble())
        return Sent(
            x = snap(place),
            width = snap(place + width) - snap(place),
            left = (cut(padLeft) / scale).toFloat() + (before / scale).toFloat(),
            right = (cut(padRight) / scale).toFloat() + (after / scale).toFloat(),
        )
    }

    /** The labels that are not drawn on one line, in boxes that are [lessSteps] of 1/64 device px narrower than the text. */
    private fun broken(lessSteps: Int, places: List<Double>): List<String> = densities.flatMap { (dpi, density) ->
        RuntimeEnvironment.setQualifiers("+${dpi}dpi")
        val context = RuntimeEnvironment.getApplication()
        assertEquals("SETUP", density, context.resources.displayMetrics.density)
        val root = BakeView(context)
        val host = BakeViewHost(
            context = context,
            onDispatchEvent = { _, _, _, _ -> },
            onSetScrollOffset = { _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onNativeCommit = {},
        ).also { it.rootViewProvider = { root } }
        host.batchRegistry.commit { host.batchRegistry.createView(2, HostNodeKind.Text, 0) }
        val view = host.resolveView(2) as BakeText
        val canvas = Canvas(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888))
        val measurer = BakeTextMeasurer(density)
        labels.withIndex().mapNotNull { (i, label) ->
            val measured = Float.fromBits((measurer.measure(label, 15f, 400, 0, -1f) ushr 32).toInt())
            val units = (measured * density * 64f).roundToInt() - lessSteps
            val place = places[i % places.size]
            val sent = sent(density, units / 64f, place, parts[i / 5 % 4] * (i % 9), parts[i / 20 % 4], parts[i / 80 % 4])
            host.batchRegistry.commit {
                host.batchRegistry.setFrame(2, sent.x, sent.x, sent.width, 60f)
                val run = DecodedTextRun(label, "", Color.BLACK, 400, fontSize = 15f, lineHeight = 20f)
                host.batchRegistry.setText(2, DecodedTextRuns(insets = FloatQuad(0f, sent.right, 0f, sent.left), runs = listOf(run)))
            }
            view.drawBakeText(canvas)
            val lines = checkNotNull(view.drawnLines()) { "SETUP: \"$label\" at $density was not drawn" }
            if (lines == 1) null
            else "\"$label\" at $density, $place dp: $lines lines, ${view.contentWidthPx() * 64} steps for $units"
        }
    }

    @Test
    fun aLabelStaysOnOneLineWhereverItsBoxIs() = assertEquals(emptyList<String>(), broken(0, places))

    /** The check sees a loss of two steps: then each label has a second line. */
    @Test
    fun aBoxTwoStepsTooNarrowIsSeen() = assertEquals(labels.size * densities.size, broken(2, places).size)
}
