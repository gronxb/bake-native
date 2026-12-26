package com.bakenative

import android.app.Activity
import android.graphics.BlurMaskFilter
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.View
import java.nio.ByteBuffer
import java.util.IdentityHashMap
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.annotation.RealObject
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowNativeBlurMaskFilter
import org.robolectric.util.ReflectionHelpers.ClassParameter

private var filters = 0

/** Counts the blur objects. The filter itself is made as always. */
@Implements(BlurMaskFilter::class)
class CountedBlurMaskFilter : ShadowNativeBlurMaskFilter() {
    @RealObject private lateinit var real: BlurMaskFilter

    @Implementation
    fun __constructor__(radius: Float, style: BlurMaskFilter.Blur) {
        filters++
        Shadow.invokeConstructor(
            BlurMaskFilter::class.java, real,
            ClassParameter.from(java.lang.Float.TYPE, radius), ClassParameter.from(BlurMaskFilter.Blur::class.java, style),
        )
    }
}

/** Counts the pieces of text that a view draws. */
private class TextCountingCanvas(bitmap: Bitmap) : Canvas(bitmap) {
    var texts = 0

    override fun drawText(text: String, x: Float, y: Float, paint: Paint) {
        texts++
        super.drawText(text, x, y, paint)
    }

    override fun drawText(text: CharSequence, start: Int, end: Int, x: Float, y: Float, paint: Paint) {
        texts++
        super.drawText(text, start, end, x, y, paint)
    }

    override fun drawTextRun(
        text: android.graphics.text.MeasuredText, start: Int, end: Int, contextStart: Int, contextEnd: Int,
        x: Float, y: Float, isRtl: Boolean, paint: Paint,
    ) {
        texts++
        super.drawTextRun(text, start, end, contextStart, contextEnd, x, y, isRtl, paint)
    }
}

/**
 * A COUNT, not a law: what the host does on the main thread in one frame for 60 letters with a blurred `text-shadow`,
 * and for a `backdrop-filter`. It prints lines that start with `BLUR`. A view that is invalidated is recorded once in the
 * frame, so the letters that ask for it are drawn here. What the render thread rasters again is not counted.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], shadows = [CountedBlurMaskFilter::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BlurWorkCountTest {
    @get:Rule val core = CoreFontAnswers()

    private val frames = 10
    private var captures = 0
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView

    private fun open() {
        activity = Robolectric.buildActivity(Activity::class.java).create().start().resume().visible().get()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(activity)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.setBackgroundColor(Color.WHITE)
        root.devState.backdropBlurFn = { _, _, _, _ -> captures++ }
        activity.setContentView(root)
        root.layout(0, 0, 320, 480)
        root.pageScrollView.applyFrame(0, 0, 320, 480)
    }

    private fun letters() = List(60) { i ->
        BakeText(activity).also {
            it.applyText("abcdefghij"[i % 10].toString(), Color.BLACK, 20f, 400, 0, 0)
            it.applyTextExtras("", FONT_SYNTHESIS_ALL, "0,2,8,${Color.RED}")
            val x = 10 + i % 10 * 30
            val y = 10 + i / 10 * 40
            it.applyFrame(x, y, x + 28, y + 30)
            root.pageScrollView.addView(it)
        }
    }

    private fun glass() = BakeView(activity).also {
        it.applyVisual(
            bgArgb = 0x1AFFFFFF, rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f, borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = false, elevationPx = 0f,
        )
        it.applyFrame(20, 20, 120, 120)
        it.setBackdropBlurRadius(4f)
        root.host.backdropBlurViews.add(it)
        root.pageScrollView.addView(it)
    }

    private data class Count(val recorded: Int, val filters: Int, val texts: Int, val captures: Int, val bitmaps: Int)

    /** The work of one frame, the same in each of ten. `change` is what the core's tick tells the host. */
    private fun count(row: String, views: List<View>, glass: BakeView? = null, change: (Int) -> Unit): Count {
        val canvas = TextCountingCanvas(Bitmap.createBitmap(320, 480, Bitmap.Config.ARGB_8888))
        val seen = IdentityHashMap<Bitmap, Boolean>()
        fun frame(n: Int): Count {
            views.forEach { shadowOf(it).clearWasInvalidated() }
            val f = filters
            val c = captures
            val t = canvas.texts
            root.devState.tickMotionForTest = { change(n); 1 }
            root.onMotionFrameTick(n * 16_000_000L)
            // What the root does at the start of its draw.
            if (root.backdropBlurDirty && root.host.backdropBlurViews.isNotEmpty()) {
                root.backdropBlurDirty = false
                root.refreshActiveBackdropBlurs()
            }
            val again = views.filter { shadowOf(it).wasInvalidated() }
            again.forEach { it.draw(canvas) }
            val fresh = glass?.backdropBlur?.bitmap?.let { seen.put(it, true) == null } ?: false
            return Count(again.size, filters - f, canvas.texts - t, captures - c, if (fresh) 1 else 0)
        }
        frame(0)
        val all = (1..frames).map { frame(it) }
        assertEquals("$row: each frame costs the same", 1, all.toSet().size)
        println("BLUR android | $row | ${all[0]}")
        return all[0]
    }

    @Test
    fun lettersWithAShadow() {
        open()
        val letters = letters()
        val direct = TextCountingCanvas(Bitmap.createBitmap(320, 480, Bitmap.Config.ARGB_8888))
        filters = 0
        letters[0].draw(direct)
        assertEquals("SETUP: one letter is one shadow", 1, filters)
        assertEquals("SETUP: a shadow and the letter", 2, direct.texts)

        count("letters, nothing changes", letters) {}
        count("letters, translate", letters) { n ->
            letters.forEach { root.host.setTransformMatrix(it, 1f, 0f, 0f, 1f, n.toFloat(), 0f, 50f, 50f) }
        }
        count("letters, scale", letters) { n ->
            letters.forEach { root.host.setTransformMatrix(it, 1f + n / 20f, 0f, 0f, 1f + n / 20f, 0f, 0f, 50f, 50f) }
        }
        count("letters, opacity", letters) { n -> letters.forEach { it.applyOpacity(0.2f + n / 20f) } }
        count("letters, the shadow's blur", letters) { n ->
            letters.forEach { it.applyTextExtras("", FONT_SYNTHESIS_ALL, "0,2,${4 + n},${Color.RED}") }
        }
        letters.forEach { it.applyTextExtras("", FONT_SYNTHESIS_ALL, "0,2,8,${Color.RED}") }
        letters.forEach { it.applyEffectsBitmap(2f, 2f, 2f, 2f, 32, 34, ByteBuffer.allocateDirect(32 * 34 * 4)) }
        assertTrue("SETUP: each letter has its overlay", letters.all { it.effectsOverlay?.isActive == true })
        count("letters with a box effect, opacity", letters) { n -> letters.forEach { it.applyOpacity(0.2f + n / 20f) } }
    }

    @Test
    fun aGlass() {
        open()
        val glass = glass()
        val move = { n: Int -> root.host.setTransformMatrix(glass, 1f, 0f, 0f, 1f, n.toFloat(), 0f, 50f, 50f) }
        val alone = count("glass moves, empty page", listOf(glass), glass, move)
        assertTrue("SETUP: the glass is refreshed", alone.captures > 0)
        count("glass moves out of the page", listOf(glass), glass) { n ->
            root.host.setTransformMatrix(glass, 1f, 0f, 0f, 1f, 210f + 5 * n, 0f, 50f, 50f)
        }
    }

    @Test
    fun aGlassOverLetters() {
        open()
        val letters = letters()
        val glass = glass()
        count("glass moves, 60 resting letters", letters, glass) { n ->
            root.host.setTransformMatrix(glass, 1f, 0f, 0f, 1f, n.toFloat(), 0f, 50f, 50f)
        }
        count("glass rests, 60 letters translate", letters, glass) { n ->
            letters.forEach { root.host.setTransformMatrix(it, 1f, 0f, 0f, 1f, n.toFloat(), 0f, 50f, 50f) }
        }
        count("glass rests, 60 letters change opacity", letters, glass) { n ->
            letters.forEach { it.applyOpacity(0.2f + n / 20f) }
        }
        count("glass rests, a tick that changes nothing here", letters, glass) {}
    }
}
