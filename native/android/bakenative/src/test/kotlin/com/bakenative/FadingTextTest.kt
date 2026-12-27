package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.nio.ByteBuffer
import kotlin.math.abs
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

private const val W = 40
private const val H = 30

/**
 * A text that fades. Its opacity is a property of the view, so nothing is drawn again. Only a text with an effects
 * overlay (`box-shadow`, `outline`, some gradients) has the opacity in its drawing, and is drawn again for each step.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FadingTextTest {
    @get:Rule val core = CoreFontAnswers()

    private lateinit var parent: BakeView
    private lateinit var text: BakeText
    private val steps = listOf(0f, 0.25f, 0.5f, 0.75f, 1f, 0.5f, 0f)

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
            applyFrame(25, 25, 25 + W, 25 + H)
        }
        parent.addView(text)
    }

    private fun BakeView.box(argb: Int) = applyVisual(
        bgArgb = argb, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f, borderArgb = 0,
        opacity = 1f, overflowClip = false, elevationPx = 0f,
    )

    private fun startOverlay() {
        val black = ByteBuffer.allocateDirect(W * H * 4)
        repeat(W * H) { black.put(0).put(0).put(0).put(-1) }
        black.rewind()
        text.applyEffectsBitmap(0f, 0f, 0f, 0f, W, H, black)
        assertTrue("SETUP: the text has its overlay", text.effectsOverlay?.isActive == true)
    }

    /** Whether `change` asks for a new drawing of the text. */
    private fun drawsAgain(change: () -> Unit): Boolean {
        shadowOf(text).clearWasInvalidated()
        change()
        return shadowOf(text).wasInvalidated()
    }

    private fun assertShown(opacity: Float, state: String) {
        val out = Bitmap.createBitmap(100, 100, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        parent.draw(Canvas(out))
        val want = (255 * (1 - opacity)).roundToInt()
        val got = Color.red(out.getPixel(25 + W / 2, 25 + H / 2))
        assertTrue("$state at opacity $opacity: grey $got, expected $want", abs(got - want) <= 1)
    }

    @Test
    fun aFadeOfAPlainTextDrawsNothingAgain() {
        for (step in steps) {
            assertFalse("opacity $step", drawsAgain { text.applyOpacity(step) })
            assertEquals(step, text.alpha, 0f)
            assertShown(step, "plain")
        }
    }

    @Test
    fun aFadeOfATextWithAnOverlayDrawsEachStep() {
        startOverlay()
        // The layer takes the opacity in 255ths, so each step here is a whole number of them.
        val steps = listOf(0f, 0.2f, 0.6f, 0.8f, 1f, 0.6f, 0f)
        for (step in steps) {
            assertTrue("opacity $step", drawsAgain { text.applyOpacity(step) })
            assertShown(step, "with an overlay")
        }
        assertFalse("the same opacity again", drawsAgain { text.applyOpacity(steps.last()) })
    }

    @Test
    fun anOverlayThatStartsOrEndsInTheMiddleOfAFadeKeepsTheOpacity() {
        text.applyOpacity(0.25f)
        assertShown(0.25f, "before")
        assertTrue("the overlay starts", drawsAgain { startOverlay() })
        assertEquals("the opacity is in the drawing", 1f, text.alpha, 0f)
        assertShown(0.25f, "the overlay has started")
        assertTrue("a step with it", drawsAgain { text.applyOpacity(0.75f) })
        assertShown(0.75f, "a step with it")
        assertTrue("the overlay ends", drawsAgain { text.clearEffectsBitmap() })
        assertEquals("the opacity is the view's again", 0.75f, text.alpha, 0f)
        assertShown(0.75f, "the overlay has ended")
        assertFalse("a step without it", drawsAgain { text.applyOpacity(0.5f) })
        assertShown(0.5f, "a step without it")
    }
}
