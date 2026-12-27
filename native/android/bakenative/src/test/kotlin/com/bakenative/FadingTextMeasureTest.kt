package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.nio.ByteBuffer
import kotlin.math.roundToInt
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode


/**
 * A text that fades. Its opacity is a property of the view, so nothing is drawn again. Only a text with an effects
 * overlay (`box-shadow`, `outline`, some gradients) has the opacity in its drawing, and is drawn again for each step.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FadingTextMeasureTest {
    @get:Rule val core = CoreFontAnswers()

    private lateinit var parent: BakeView
    private lateinit var text: BakeText

    /** A black box with a blurred `text-shadow` on white. The text is black too, so that each pixel shows the opacity. */
    @Before
    fun mount() {
        val context = RuntimeEnvironment.getApplication()
        parent = BakeView(context).apply {
            box(Color.WHITE)
            applyFrame(0, 0, 100, 100)
        }
        text = BakeText(context).apply {
            applyVisual(
                bgArgb = Color.BLACK, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f, borderArgb = 0,
                opacity = 1f, overflowClip = false, elevationPx = 0f,
            )
            applyText("a", Color.BLACK, 20f, 400, 0, 0)
            applyTextExtras("", FONT_SYNTHESIS_ALL, "0,2,8,${Color.BLACK}")
            applyFrame(25, 25, 25 + 40, 25 + 30)
        }
        parent.addView(text)
    }

    private fun BakeView.box(argb: Int) = applyVisual(
        bgArgb = argb, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f, borderArgb = 0,
        opacity = 1f, overflowClip = false, elevationPx = 0f,
    )

    private fun startOverlay() {
        val black = ByteBuffer.allocateDirect(40 * 30 * 4)
        repeat(40 * 30) { black.put(0).put(0).put(0).put(-1) }
        black.rewind()
        text.applyEffectsBitmap(0f, 0f, 0f, 0f, 40, 30, black)
        assertTrue("SETUP: the text has its overlay", text.effectsOverlay?.isActive == true)
    }

    private fun grey(draw: (Canvas) -> Unit): Int {
        val out = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        draw(Canvas(out))
        return Color.red(out.getPixel(45, 40))
    }

    /** Only measures. It fails on purpose, so that the report holds the table. */
    @Test
    fun table() {
        val opacities = listOf(0.2f, 0.25f, 0.4f, 0.5f, 0.6f, 0.75f, 0.8f)
        val plain = opacities.map { o -> text.applyOpacity(o); grey(parent::draw) }
        text.applyOpacity(1f)
        startOverlay()
        val overlay = opacities.map { o -> text.applyOpacity(o); grey(parent::draw) }
        val rows = opacities.mapIndexed { i, o ->
            val alpha = (o * 255f).roundToInt()
            val layer = grey { c -> c.saveLayerAlpha(null, alpha); c.drawColor(Color.BLACK); c.restore() }
            val fill = grey { c -> c.drawColor(Color.argb(alpha, 0, 0, 0)) }
            "opacity $o alpha $alpha exact ${255 * (1 - o)}: plain ${plain[i]}, overlay ${overlay[i]}, a bare layer $layer, a bare fill $fill"
        }
        throw AssertionError("MEASURED\n" + rows.joinToString("\n"))
    }
}
