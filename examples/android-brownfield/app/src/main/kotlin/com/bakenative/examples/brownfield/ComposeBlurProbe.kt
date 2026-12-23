package com.bakenative.examples.brownfield

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.PixelCopy
import android.view.View
import android.widget.FrameLayout
import android.widget.TextView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import com.bakenative.NativeView
import com.bakenative.ViewDefinition
import com.bakenative.ViewEventEmitter
import kotlin.math.abs

/** A plain view behind the same blur. It counts its software draws, which shows that a capture ran. */
object ComposeBlurProbeCounter : NativeView<View> {
    var softDraws = 0

    override fun definition() = ViewDefinition<View> {
        Name("ComposeBlurProbeCounter")
        View { context ->
            object : View(context) {
                override fun onDraw(canvas: android.graphics.Canvas) {
                    if (!canvas.isHardwareAccelerated) softDraws++
                }
            }
        }
    }
}

/** Test branch only (#730): registered in [BrownfieldApp], shown by tests/compose-blur-probe. */
object ComposeBlurProbe : NativeView<ComposeBlurProbeView> {
    override fun definition() = ViewDefinition<ComposeBlurProbeView> {
        Name("ComposeBlurProbe")
        View { context, emit -> ComposeBlurProbeView(context, emit) }
        Prop<Boolean>("imageInLayer") { view, inLayer -> view.imageInLayer = inLayer }
    }
}

/**
 * Compose content with a real hardware bitmap in its middle, the right part behind a blur. For each
 * [Kind] of content it asks for one capture, then changes only that kind twice, and compares the left
 * part of the window's own pixels after each. Nothing else in the window changes between a capture and
 * a check, so content whose invalidation got lost stays at its old colour. The first round has no
 * capture before it: it shows that the check itself works.
 */
class ComposeBlurProbeView(context: Context, private val emit: ViewEventEmitter) : FrameLayout(context) {
    var imageInLayer by mutableStateOf(true)
    private val steps = Kind.entries.associateWith { mutableIntStateOf(0) }
    private val main = Handler(Looper.getMainLooper())
    private val density = resources.displayMetrics.density
    private val image = Bitmap.createBitmap(32, 32, Bitmap.Config.ARGB_8888)
        .apply { eraseColor(IMAGE) }.copy(Bitmap.Config.HARDWARE, false)
    private val report = TextView(context).apply { textSize = 12f; text = "running" }
    private val failures = mutableListOf<String>()
    private var softBefore = 0
    private var softAfter = 0
    private var captures = 0
    private var composeDraws = 0
    private var previousText: Pair<Int, IntArray>? = null
    private var started = false

    init {
        addView(report, LayoutParams(-1, dp(50)).apply { topMargin = dp(240) })
    }

    private fun dp(v: Int) = (v * density + 0.5f).toInt()

    private fun step(kind: Kind) = steps.getValue(kind).intValue

    private fun colour(kind: Kind) = COLORS[step(kind) % COLORS.size]

    @Composable
    private fun Rows() = Column(Modifier.fillMaxWidth()) {
        val row = Modifier.fillMaxWidth().height(ROW.dp)
        Box(row.count { softBefore++ }.background(Color(colour(Kind.RECOMPOSED)))) // 0
        Canvas(row) { drawRect(Color(colour(Kind.DRAWN))) } // 1
        Canvas(row.graphicsLayer {}) { drawRect(Color(colour(Kind.LAYER))) } // 2
        Image( // 3
            image.asImageBitmap(), null,
            if (imageInLayer) row.graphicsLayer {} else row, contentScale = ContentScale.FillBounds,
        )
        Box(row.count { softAfter++ }.background(Color(colour(Kind.RECOMPOSED_BELOW)))) // 4
        Canvas(row) { drawRect(Color(colour(Kind.DRAWN_BELOW))) } // 5
        Canvas(row.graphicsLayer {}) { drawRect(Color(colour(Kind.LAYER_BELOW))) } // 6
        Box(row.background(Color.White)) { // 7: only a property of the layer changes
            Box(
                Modifier.width(60.dp).height(ROW.dp)
                    .graphicsLayer { translationX = (if (step(Kind.MOVED) % 2 == 0) 0 else 80) * density }
                    .background(Color.Black),
            )
        }
        BasicText("step ${step(Kind.TEXT)} of the text", row) // 8
    }

    private fun Modifier.count(add: () -> Unit) = drawBehind {
        drawIntoCanvas { if (!it.nativeCanvas.isHardwareAccelerated) add() }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (started) return
        started = true
        // The engine lays a view out before it is in a window, where a ComposeView cannot compose yet.
        addView(ComposeView(context).apply { setContent { Rows() } }, LayoutParams(-1, dp(240)))
        post {
            measure(
                MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
            )
            layout(left, top, right, bottom)
        }
        // The second case starts when the first is done: its commits would redraw the first.
        main.postDelayed(if (imageInLayer) 1500 else 1500 + 13_000) {
            check("start") { round(captured = false) { round(captured = true) { finish() } } }
        }
    }

    private fun round(captured: Boolean, kinds: List<Kind> = Kind.entries, then: () -> Unit) {
        val kind = kinds.firstOrNull() ?: return then()
        val changes = {
            change(kind, "first") { change(kind, "second") { round(captured, kinds.drop(1), then) } }
        }
        if (captured) capture(kind.name, changes) else changes()
    }

    private fun Handler.postDelayed(ms: Long, run: () -> Unit) = postDelayed(Runnable(run), ms)

    private fun capture(name: String, then: () -> Unit) {
        val before = softBefore
        val after = softAfter
        val counted = ComposeBlurProbeCounter.softDraws
        emit("capture", emptyMap())
        main.postDelayed(350) {
            // Without a capture the run would prove nothing.
            val above = softBefore - before
            val below = softAfter - after
            captures += if (ComposeBlurProbeCounter.softDraws > counted) 1 else 0
            composeDraws += above + below
            log("capture before $name: Compose drew above the image $above times, below it $below times")
            check("capture before $name", then)
        }
    }

    private fun change(kind: Kind, which: String, then: () -> Unit) {
        steps.getValue(kind).intValue++
        main.postDelayed(250) { check("$which change of $kind", then) }
    }

    private fun check(name: String, then: () -> Unit) {
        val at = IntArray(2).also(::getLocationInWindow)
        val w = dp(160)
        val h = dp(ROW * ROWS)
        val shot = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val window = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
            .filterIsInstance<Activity>().first().window
        PixelCopy.request(window, Rect(at[0], at[1], at[0] + w, at[1] + h), shot, { code ->
            val wrong = mutableListOf<String>()
            if (code != PixelCopy.SUCCESS) wrong += "PixelCopy $code"
            fun expect(row: Int, what: String, want: Int, x: Int = 20) {
                val got = shot.getPixel(dp(x), dp(row * ROW + ROW / 2))
                if (!near(got, want)) wrong += "$what is ${hex(got)} (${COLORS.indexOfFirst { near(got, it) }}), not ${hex(want)}"
            }
            expect(0, "RECOMPOSED", colour(Kind.RECOMPOSED))
            expect(1, "DRAWN", colour(Kind.DRAWN))
            expect(2, "LAYER", colour(Kind.LAYER))
            expect(3, "image", IMAGE)
            expect(4, "RECOMPOSED_BELOW", colour(Kind.RECOMPOSED_BELOW))
            expect(5, "DRAWN_BELOW", colour(Kind.DRAWN_BELOW))
            expect(6, "LAYER_BELOW", colour(Kind.LAYER_BELOW))
            expect(7, "moved layer", if (step(Kind.MOVED) % 2 == 0) BLACK else WHITE)
            expect(7, "moved layer's end", if (step(Kind.MOVED) % 2 == 0) WHITE else BLACK, 110)
            val text = IntArray(w * dp(ROW)).also { shot.getPixels(it, 0, w, 0, dp(8 * ROW), w, dp(ROW)) }
            if (text.all { it == text[0] }) wrong += "text is not drawn"
            if (previousText?.first != step(Kind.TEXT) && previousText?.second?.contentEquals(text) == true) wrong += "text did not change"
            previousText = step(Kind.TEXT) to text
            log("$name: ${if (wrong.isEmpty()) "ok" else wrong.joinToString("; ")}")
            if (wrong.isNotEmpty()) failures += name
            then()
        }, main)
    }

    private fun finish() {
        val result = when {
            captures < Kind.entries.size -> "INVALID: only $captures captures"
            failures.isEmpty() -> "PASS"
            else -> "FAIL: ${failures.joinToString()}"
        }
        log("RESULT $result ($captures captures, Compose drew in them $composeDraws times)")
        report.text = "${if (imageInLayer) "layer" else "view"} RESULT $result, $captures captures"
    }

    private fun log(line: String) {
        Log.i("ComposeBlurProbe", "[image in ${if (imageInLayer) "layer" else "view"}] $line")
    }

    private fun near(a: Int, b: Int) = (0..16 step 8).all { abs(((a shr it) and 255) - ((b shr it) and 255)) < 24 }

    private fun hex(c: Int) = "#%06x".format(c and 0xFFFFFF)

    /** What a state change reaches: a recomposition, a draw, a layer's draw, a layer's property, text. */
    private enum class Kind { RECOMPOSED, DRAWN, LAYER, RECOMPOSED_BELOW, DRAWN_BELOW, LAYER_BELOW, MOVED, TEXT }

    private companion object {
        const val ROW = 26
        const val ROWS = 9
        const val IMAGE = 0xFFFF00FF.toInt()
        const val BLACK = 0xFF000000.toInt()
        const val WHITE = 0xFFFFFFFF.toInt()
        val COLORS = intArrayOf(
            0xFFFF0000.toInt(), 0xFF00A000.toInt(), 0xFF0000FF.toInt(),
            0xFFFFC000.toInt(), 0xFF00C0C0.toInt(), 0xFF808080.toInt(),
        )
    }
}
