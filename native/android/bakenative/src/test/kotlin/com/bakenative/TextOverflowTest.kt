package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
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
import java.io.File

/**
 * `white-space: nowrap` without `text-overflow: ellipsis` (`maxLines = 1, textOverflow = 0`)
 * draws the unwrapped line up to the box edge (clipped by `overflow: hidden` if set), never
 * replacing the trailing characters with an ellipsis (`…`).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextOverflowTest {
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

    private fun renderLabel(textOverflow: Int, widthPx: Int = 120, heightPx: Int = 24): Bitmap {
        val ctx = RuntimeEnvironment.getApplication()
        val tv = BakeText(ctx)
        tv.applyVisual(
            bgArgb = Color.WHITE,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0,
            opacity = 1f, overflowClip = true, elevationPx = 0f,
        )
        tv.applyText(
            str = "Label text that runs past its box",
            argb = Color.BLACK,
            fontSizePx = 20f,
            weight = 400,
            maxLines = 1,
            textAlign = 0,
            textOverflow = textOverflow,
            lineHeightPx = 24f,
        )
        tv.applyFrame(0, 0, widthPx, heightPx)
        val bmp = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        tv.draw(Canvas(bmp))
        return bmp
    }

    @Test
    fun nowrapWithoutEllipsisClipsTextInsteadOfDrawingEllipsis() {
        val clipped = renderLabel(textOverflow = 0)
        val ellipsized = renderLabel(textOverflow = 1)

        // Compare pixels in the right quarter (x = 90..119): with `textOverflow = 0`, "tha"
        // fills the upper-body/ascender rows (y = 4..14) near the right edge; with ellipsis
        // (`Label text …`), that upper band is empty white above the baseline dots.
        var upperInkClipped = 0
        var upperInkEllipsis = 0
        for (y in 4..12) {
            for (x in 92 until 118) {
                if ((clipped.getPixel(x, y) and 0xFF) < 200) upperInkClipped++
                if ((ellipsized.getPixel(x, y) and 0xFF) < 200) upperInkEllipsis++
            }
        }
        assertTrue(
            "expected unwrapped clipped text ('tha') to draw ascender/x-height ink near the right edge " +
                "(clipped=$upperInkClipped, ellipsized=$upperInkEllipsis)",
            upperInkClipped > upperInkEllipsis + 15,
        )
    }

    @Test
    fun singleLineClampBreaksAtWordBoundaryBeforeEllipsisAsChromiumDoes() {
        val ctx = RuntimeEnvironment.getApplication()
        val text = "Single line clamped text that is deliberately long enough to exceed a narrow container width"
        val tv = BakeText(ctx)
        tv.applyText(
            str = text,
            argb = Color.BLACK,
            fontSizePx = 13f,
            weight = 400,
            maxLines = 1,
            textAlign = 0,
            textOverflow = 1,
            lineHeightPx = 18f,
        )
        tv.applyFrame(0, 0, 220, 18)
        val bmp = Bitmap.createBitmap(220, 18, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        tv.draw(Canvas(bmp))

        // At 13px Bake Parity Sans in 220px, Chromium `-webkit-line-clamp: 1` wraps before
        // "deliberately" -> "Single line clamped text that is …" (ends around x ≈ 195).
        // Mid-word truncation ("…is del…") draws glyphs past x = 200.
        var inkPast202 = 0
        for (y in 0 until 18) {
            for (x in 202 until 220) {
                if ((bmp.getPixel(x, y) and 0xFF) < 220) inkPast202++
            }
        }
        assertTrue(
            "expected word-boundary clamp ('…is …') with no ink past x=202, found $inkPast202 dark px",
            inkPast202 == 0,
        )
    }

    @Test
    @Config(qualifiers = "xhdpi")
    fun multiLineTextDrawsEachLineAtChromiumsBaselineAndStep() {
        val ctx = RuntimeEnvironment.getApplication()
        val tv = BakeText(ctx)
        // 2x density: 14dp fontSize = 28px, 20dp lineHeight = 40px, 2 lines -> 80px tall.
        // At 2x Bake Parity Sans 14dp, rounded ascent=32px, descent=8px, contentArea=40px.
        // Line 0 baseline = 32px, Line 1 baseline = 72px (40 + 32).
        // Compare multi-line line 1 against a single-line BakeText at the same 40px line box.
        val lineText = "HHHHHH"
        tv.applyText(
            str = "$lineText $lineText",
            argb = Color.BLACK,
            fontSizePx = 28f,
            weight = 400,
            maxLines = 0,
            textAlign = 0,
            lineHeightPx = 40f,
        )
        tv.applyFrame(0, 0, 140, 80)
        val multiBmp = Bitmap.createBitmap(140, 80, Bitmap.Config.ARGB_8888)
        multiBmp.eraseColor(Color.WHITE)
        tv.draw(Canvas(multiBmp))

        val single = BakeText(ctx)
        single.applyText(
            str = lineText,
            argb = Color.BLACK,
            fontSizePx = 28f,
            weight = 400,
            maxLines = 1,
            textAlign = 0,
            lineHeightPx = 40f,
        )
        single.applyFrame(0, 0, 140, 40)
        val singleBmp = Bitmap.createBitmap(140, 40, Bitmap.Config.ARGB_8888)
        singleBmp.eraseColor(Color.WHITE)
        single.draw(Canvas(singleBmp))

        fun inkBottomY(bmp: Bitmap, yStart: Int, yEnd: Int): Int {
            var bottom = -1
            for (y in yStart until yEnd) {
                for (x in 0 until bmp.width) {
                    if ((bmp.getPixel(x, y) and 0xFF) < 200) bottom = y
                }
            }
            return bottom
        }
        val singleBottom = inkBottomY(singleBmp, 0, 40)
        val line0Bottom = inkBottomY(multiBmp, 0, 40)
        val line1Bottom = inkBottomY(multiBmp, 40, 80) - 40
        assertTrue(
            "expected multi-line baselines to match single-line Chromium baseline " +
                "(single=$singleBottom, line0=$line0Bottom, line1=$line1Bottom)",
            line0Bottom == singleBottom && line1Bottom == singleBottom,
        )
    }

    @Test
    @Config(qualifiers = "xhdpi")
    fun explicitHyphenAllowsLineBreakAsChromiumDoes() {
        val ctx = RuntimeEnvironment.getApplication()
        val tv = BakeText(ctx)
        val text = "51 components: the shadcn CLI's files, on app-owned stand-ins where a package does not build for native. Open one to try it."
        // 2x density: 14dp fontSize = 28px, 20dp lineHeight = 40px, 310dp wide = 620px.
        // Chromium (CSS Text 3 / UAX #14) breaks line 1 after the explicit hyphen:
        // "51 components: the shadcn CLI's files, on app-" -> dark ink extends past x = 560.
        tv.applyText(
            str = text,
            argb = Color.BLACK,
            fontSizePx = 28f,
            weight = 400,
            maxLines = 0,
            textAlign = 0,
            lineHeightPx = 40f,
        )
        tv.applyFrame(0, 0, 620, 120)
        val bmp = Bitmap.createBitmap(620, 120, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        tv.draw(Canvas(bmp))

        var line0MaxX = -1
        for (y in 0 until 40) {
            for (x in 0 until 620) {
                if ((bmp.getPixel(x, y) and 0xFF) < 200 && x > line0MaxX) line0MaxX = x
            }
        }
        assertTrue(
            "expected line 0 to include 'app-' past x=560 as Chromium does, got line0MaxX=$line0MaxX",
            line0MaxX >= 560,
        )
    }

    @Test
    fun inlineFragmentsRenderPerFragmentBackgroundAndText() {
        val ctx = RuntimeEnvironment.getApplication()
        val tv = BakeText(ctx)
        tv.applyVisual(
            bgArgb = Color.rgb(255, 240, 180),
            rTL = 0f,
            rTR = 0f,
            rBR = 0f,
            rBL = 0f,
            borderWidthPx = 0f,
            borderArgb = 0,
            borderStyle = 0,
            elevationPx = 0f,
            opacity = 1f,
            overflowClip = false,
        )
        tv.applyText(
            str = "alpha beta",
            argb = Color.BLACK,
            fontSizePx = 14f,
            weight = 400,
            maxLines = 0,
            textAlign = 0,
            lineHeightPx = 20f,
        )
        // Fragment 0 on line 0 at x=60..120, fragment 1 on line 1 at x=0..50; union box is 120x40.
        // Top-left (10, 10) must remain white (outside both fragments), while (70, 10) and (10, 30)
        // receive the highlight background and glyph ink.
        tv.setInlineFragments(
            floatArrayOf(
                60f, 0f, 60f, 20f, 0f, 0f, 0f, 0f,
                0f, 20f, 50f, 20f, 0f, 0f, 0f, 0f,
            ),
            arrayOf("alpha", "beta"),
        )
        tv.applyFrame(0, 0, 120, 40)
        val bmp = Bitmap.createBitmap(120, 40, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.WHITE)
        tv.draw(Canvas(bmp))

        assertTrue("top-left outside fragment 0 must stay white", bmp.getPixel(10, 10) == Color.WHITE)
        var line0Ink = 0
        var line1Ink = 0
        for (y in 0 until 20) for (x in 60 until 120) if ((bmp.getPixel(x, y) and 0xFF) < 120) line0Ink++
        for (y in 20 until 40) for (x in 0 until 50) if ((bmp.getPixel(x, y) and 0xFF) < 120) line1Ink++
        assertTrue("expected glyph ink in both wrapped fragments (line0=$line0Ink, line1=$line1Ink)", line0Ink > 10 && line1Ink > 10)
    }

    @Test
    fun backdropBlurCapturesUnderlyingViewsOnlyAndClampsToViewport() {
        val ctx = RuntimeEnvironment.getApplication()
        // 1. Capture bounds clamp strictly to the element's border box and viewport (no outward pad).
        assertEquals(
            android.graphics.Rect(0, 0, 100, 80),
            computeBackdropCaptureBounds(android.graphics.Rect(0, 0, 100, 80), 100, 80),
        )
        assertEquals(
            android.graphics.Rect(30, 20, 60, 50),
            computeBackdropCaptureBounds(android.graphics.Rect(30, 20, 60, 50), 100, 80),
        )

        // 2. Backdrop capture excludes target + foreground siblings and composites target bg on top.
        val root = BakeView(ctx)
        val under = BakeView(ctx)
        under.applyVisual(
            bgArgb = Color.rgb(40, 120, 220),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )
        val overlay = BakeView(ctx)
        overlay.applyVisual(
            bgArgb = Color.argb(64, 0, 0, 0),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )
        overlay.setBackdropBlurRadius(4f)
        val modal = BakeView(ctx)
        modal.applyVisual(
            bgArgb = Color.RED,
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )

        root.addView(under)
        root.addView(overlay)
        root.addView(modal)
        root.applyFrame(0, 0, 60, 40)
        under.applyFrame(0, 0, 60, 40)
        overlay.applyFrame(0, 0, 60, 40)
        modal.applyFrame(10, 10, 40, 30)

        var blurredDims = Pair(0, 0)
        var capturedBytes = IntArray(4)
        refreshBackdropBlur(
            target = overlay,
            snapshotRoot = root,
            fallbackBgArgb = Color.WHITE,
            density = 2f,
        ) { buf, w, h, sigma ->
            blurredDims = Pair(w, h)
            assertEquals(8f, sigma, 0.01f)
            val off = (20 * w + 25) * 4
            for (i in 0 until 4) capturedBytes[i] = buf.get(off + i).toInt() and 0xFF
        }

        assertEquals(Pair(60, 40), blurredDims)
        assertTrue(overlay.backdropBlur?.hasBitmap == true)
        // Center pixel (25, 20) sits under `modal` (RED), so it must capture `under` (40, 120, 220),
        // NOT the foreground `modal` red panel. Read via Bitmap.getPixel so the assertion is
        // independent of host Skia's kN32_SkColorType byte order (RGBA on macOS/Android, BGRA on
        // Linux/Windows Robolectric native runtime).
        val capturedPx = overlay.backdropBlur!!.bitmap!!.getPixel(25, 20)
        assertEquals(40, Color.red(capturedPx))
        assertEquals(120, Color.green(capturedPx))
        assertEquals(220, Color.blue(capturedPx))
        assertEquals(120, capturedBytes[1])
        assertEquals(setOf(40, 220), setOf(capturedBytes[0], capturedBytes[2]))
        assertEquals(android.view.View.VISIBLE, overlay.visibility)
        assertEquals(android.view.View.VISIBLE, modal.visibility)
    }

    @Test
    fun backdropBlurDoesNotMutateVisibilityOrClearFocusOnForegroundSibling() {
        val ctx = RuntimeEnvironment.getApplication()
        val root = BakeView(ctx)
        val under = BakeView(ctx)
        under.applyVisual(
            bgArgb = Color.rgb(30, 90, 200),
            rTL = 0f, rTR = 0f, rBR = 0f, rBL = 0f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )
        val overlay = BakeView(ctx)
        overlay.setBackdropBlurRadius(4f)
        var visibilityChangedCalls = 0
        val modal = object : BakeView(ctx) {
            override fun setVisibility(visibility: Int) {
                visibilityChangedCalls++
                super.setVisibility(visibility)
            }
        }
        val input = android.widget.EditText(ctx)
        var blurEvents = 0
        input.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) blurEvents++
        }
        modal.addView(input)

        root.addView(under)
        root.addView(overlay)
        root.addView(modal)
        root.applyFrame(0, 0, 60, 40)
        under.applyFrame(0, 0, 60, 40)
        overlay.applyFrame(0, 0, 60, 40)
        modal.applyFrame(10, 10, 40, 30)
        input.layout(0, 0, 40, 30)

        assertTrue(input.requestFocus())
        assertTrue(input.isFocused)
        visibilityChangedCalls = 0
        blurEvents = 0

        refreshBackdropBlur(
            target = overlay,
            snapshotRoot = root,
            fallbackBgArgb = Color.WHITE,
            density = 1f,
        ) { _, _, _, _ -> }

        assertEquals(0, visibilityChangedCalls)
        assertEquals(0, blurEvents)
        assertTrue(input.isFocused)
        assertEquals(emptySet<android.view.View>(), collectForegroundViewsForBackdrop(BakeView(ctx), root))
    }

    @Test
    fun squareBoxWithSubHalfRadiusDrawsRoundedRectNotCenteredCircle() {
        val ctx = RuntimeEnvironment.getApplication()
        val v = BakeView(ctx)
        // 88x88 px square with 24px border-radius (< 44px half): must paint a rounded square
        // reaching x=2, y=44 (not a centered 48x48 circle starting at x=20).
        v.applyVisual(
            bgArgb = Color.rgb(34, 197, 94),
            rTL = 24f, rTR = 24f, rBR = 24f, rBL = 24f,
            borderWidthPx = 0f, borderArgb = 0, borderStyle = 0,
            elevationPx = 0f, opacity = 1f, overflowClip = false,
        )
        v.applyFrame(0, 0, 88, 88)
        val bmp = Bitmap.createBitmap(88, 88, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.BLACK)
        v.draw(Canvas(bmp))

        // Mid-left edge at (2, 44) must be green, while outer corner (0, 0) remains black.
        assertEquals(Color.rgb(34, 197, 94), bmp.getPixel(2, 44))
        assertEquals(Color.rgb(34, 197, 94), bmp.getPixel(85, 44))
        assertEquals(Color.BLACK, bmp.getPixel(0, 0))
    }

    @Test
    fun dumpLineCountReflectsWrappedInlineFragments() {
        val ctx = RuntimeEnvironment.getApplication()
        val tv = BakeText(ctx)
        tv.applyText(
            str = "commit to",
            argb = Color.BLACK,
            fontSizePx = 14f,
            weight = 400,
            maxLines = 0,
            textAlign = 0,
            lineHeightPx = 20f,
        )
        tv.applyFrame(0, 0, 300, 40)
        assertEquals(1, tv.dumpLineCount())
        tv.setInlineFragments(
            floatArrayOf(
                240f, 0f, 60f, 20f, 0f, 0f, 0f, 0f,
                0f, 20f, 20f, 20f, 0f, 0f, 0f, 0f,
            ),
            arrayOf("commit", "to"),
        )
        assertEquals(2, tv.dumpLineCount())
    }
}
