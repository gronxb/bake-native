package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import kotlin.math.abs
import kotlin.math.ceil

/**
 * The font metrics the Android host gives the core (`bake_host.font_metrics`, through
 * `BakeViewHost.fontMetrics`) against Chromium: Bake Parity Sans
 * (tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf) at 1x, a span's content area split at its
 * baseline and its block's `line-height: normal`, as Chromium 1255 reports them.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FontMetricsTest {
    private val font: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf") }
        .first { it.isFile }

    // Chromium: font size to (ascent, descent, line-height: normal).
    private val chromium = linkedMapOf(
        12f to floatArrayOf(14f, 3f, 17f),
        14f to floatArrayOf(16f, 4f, 20f),
        15f to floatArrayOf(17f, 4f, 21f),
        16f to floatArrayOf(19f, 5f, 24f),
        20f to floatArrayOf(23f, 6f, 29f),
    )

    private fun host() = BakeViewHost(
        context = RuntimeEnvironment.getApplication(),
        onDispatchEvent = { _, _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
    )

    @Before
    fun parityFont() {
        BakeTypefaceCache.registerFont("Bake Parity Sans", font)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
    }

    @After
    fun systemFont() {
        BakeTypefaceCache.setDefaultFamily(null)
    }

    @Test
    fun repeatedLabelsFollowWidthLineLimitAndFontChangesOnTheSameHost() {
        val reused = host()
        val label = "Limited edition cotton jacket"
        fun compare(text: String, width: Float, lines: Int, size: Float = 15f, weight: Int = 400): Long {
            val expected = host().measureText(text, size, weight, lines, width)
            val actual = reused.measureText(text, size, weight, lines, width)
            assertEquals(expected, actual)
            return actual
        }
        val wide = compare(label, 400f, 0)
        val wrapped = compare(label, 64f, 0)
        assertNotEquals(wide, wrapped)
        assertNotEquals(wrapped, compare(label, 64f, 1))
        assertNotEquals(wide, compare(label, 400f, 0, size = 20f))
        assertNotEquals(wide, compare("Sale", 400f, 0))
        assertEquals(wide, compare(label, 400f, 0))
        BakeTypefaceCache.setDefaultFamily(null)
        assertNotEquals(wide, compare(label, 400f, 0))
        compare(label, 400f, 0, weight = 700)
        BakeTypefaceCache.setDefaultFamily("Bake Parity Sans")
        assertEquals(wrapped, compare(label, 64f, 0))
    }

    @Test
    fun hostReportsChromiumsMetricsForItsMeasureFont() {
        val host = host()
        for ((size, want) in chromium) {
            val m = host.fontMetrics(size, 400)
            assertArrayEquals("${size}px", want, m, 0f)
            // measureText's line is the same line-height: normal.
            val h = java.lang.Float.intBitsToFloat((host.measureText("Ag", size, 400, 0, -1f) and 0xFFFFFFFFL).toInt())
            assertEquals("${size}px measureText line", m[2], h, 0f)
        }
    }

    /**
     * A text field's width is `size` times the advance of 'x', so the core needs the font's own
     * (1020 / 2048 em). `services::char_advances` asks `runAdvances` at 2048px and scales the answer,
     * because Android cuts a text size to 1/64 px and a shaped advance to 1/256 px.
     */
    @Test
    fun runAdvancesKeepTheFontsUnroundedCharacterWidths() {
        val measurer = BakeTextMeasurer(3f)
        val sizes = listOf(13.7f, 14f, 15f, 16f, 18f, 19.07f, 23f, 23.75f)
        fun advance(ch: String, size: Float) = measurer.runAdvances("", ch, size, 400, false, false, 0)[0]
        for ((ch, units) in listOf("x" to 1020, "0" to 1137)) {
            val em = advance(ch, 2048f) / 2048
            for (size in sizes) {
                val (expected, actual) = size * units / 2048 to em * size
                assertEquals("$ch at ${size}px: expected $expected, got $actual", expected, actual, 0.0005f)
            }
        }
        // Calibration: asked at the field's own size, Android's answer is not the font's.
        val direct = sizes.map { advance("x", it) - it * 1020 / 2048 }
        assertTrue("x asked at its own size differs by $direct", direct.any { abs(it) > 0.0005f })
        val measured = Float.fromBits((measurer.measure("x", 19.07f, 400, 1, -1f) ushr 32).toInt())
        assertNotEquals("a measured text is rounded up", 19.07f * 1020 / 2048, measured, 0.0005f)
    }

    /** Calibration: ceiling each metric (WebKit's iOS rule) is not Chromium's: 12px's descent is 3. */
    @Test
    fun ceiledMetricsAreRejected() {
        val paint = android.graphics.Paint().apply {
            textSize = 12f
            typeface = BakeTypefaceCache.get(400)
        }
        assertNotEquals(3f, ceil(paint.fontMetrics.descent))
        assertEquals(3f, host().fontMetrics(12f, 400)[1])
    }

    /**
     * At 2x (xhdpi) Chromium rounds each metric to a device pixel: half CSS px, so a 15px span's
     * content area is 22 (17.5 + 4.5), as the Android WebView reports it (parity5 react-view-defaults
     * on a Samsung A18), not the 21 that rounding in CSS px gives.
     */
    @Test
    @Config(qualifiers = "xhdpi")
    fun metricsAreRoundedToDevicePixels() {
        val host = host()
        val chromium2x = linkedMapOf(
            12f to floatArrayOf(14f, 3.5f, 17.5f),
            14f to floatArrayOf(16f, 4f, 20f),
            15f to floatArrayOf(17.5f, 4.5f, 22f),
            16f to floatArrayOf(18.5f, 4.5f, 23f),
            20f to floatArrayOf(23f, 6f, 29f),
        )
        for ((size, want) in chromium2x) {
            val m = host.fontMetrics(size, 400)
            assertArrayEquals("${size}px at 2x", want, m, 0f)
            val h = java.lang.Float.intBitsToFloat((host.measureText("Ag", size, 400, 0, -1f) and 0xFFFFFFFFL).toInt())
            assertEquals("${size}px measureText line at 2x", m[2], h, 0f)
        }
    }

    /**
     * A single line's baseline as Chromium places it (device px): 14px Bake Parity Sans at 2x in a
     * 20px line (40 device px) has a content area of 32 + 8 = 40, so the baseline is 32 below the
     * line's top; 15px (35 + 9 = 44) in the same line floors its leading of -2 and sits at 33.
     * Calibration: the unrounded ascent (32.48) is not it.
     */
    @Test
    fun aLinesBaselineIsChromiums() {
        assertEquals(32f, chromiumBaseline(0f, 40f, 32f, 40f), 0f)
        assertEquals(33f, chromiumBaseline(0f, 40f, 35f, 44f), 0f)
        assertEquals(43f, chromiumBaseline(10f, 40f, 35f, 44f), 0f)
        assertNotEquals(32f, chromiumBaseline(0f, 40f, 32.48f, 40.55f))
    }

    @Test
    @Config(sdk = [34, 35])
    fun spacingStartsAfterTheFirstGlyphAndTracksChangesToFontSize() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.layout(0, 0, 180, 80)
        fun ink(size: Float, spacing: Float): IntRange {
            view.applyText("Hxxx", Color.BLACK, size, 400, 1, 0, letterSpacingPx = spacing)
            val bitmap = Bitmap.createBitmap(180, 80, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(bitmap))
            val columns = (0 until bitmap.width).filter { x ->
                (0 until bitmap.height).any { y -> Color.alpha(bitmap.getPixel(x, y)) >= 128 }
            }
            return columns.first()..columns.last()
        }
        // Chromium, 40px Bake Parity Sans. Changing the three gaps moves only the trailing edge.
        assertEquals(4..87, ink(40f, 0f))
        assertEquals(4..75, ink(40f, -4f))
        assertEquals(4..99, ink(40f, 4f))
        ink(20f, -4f)
        assertEquals(4..75, ink(40f, -4f))
    }

    @Test
    @Config(sdk = [34, 35])
    fun centeredLinesKeepTheirFractionalAdvance() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.layout(0, 0, 341, 140)
        view.applyText("BakeNative\nOctane", Color.BLACK, 40f, 400, 0, 1, lineHeightPx = 70f)
        val bitmap = Bitmap.createBitmap(341, 140, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        fun inkCenter(top: Int): Float {
            var ink = 0L
            var moment = 0L
            for (y in top until top + 70) for (x in 0 until bitmap.width) {
                val a = Color.alpha(bitmap.getPixel(x, y))
                ink += a
                moment += a * x
            }
            return moment.toFloat() / ink
        }
        // Chromium, same font and width. Line origins are 64.65625px and 104.1875px.
        assertEquals(165.23f, inkCenter(0), 0.4f)
        assertEquals(168.99f, inkCenter(70), 0.4f)
    }

    @Test
    @Config(qualifiers = "xhdpi")
    fun subpixelRunAdvanceAvoidsIntegerCeilDriftAcrossInlineRuns() {
        val host = host()
        fun widthOf(s: String, size: Float): Float =
            java.lang.Float.intBitsToFloat((host.measureText(s, size, 400, 0, -1f) ushr 32).toInt())

        // Space at 16px Bake Parity Sans is ~4.44dp, not integer-ceiled 5.0dp.
        val spaceW = widthOf(" ", 16f)
        org.junit.Assert.assertTrue("expected fractional space width < 4.9dp, got $spaceW", spaceW > 3.5f && spaceW < 4.9f)

        // Exact `app-inline` `p.ifc.metrics` run sequence before `<span class="dot top">`
        // (JSX strips the newline indentation between `,` and `<span class="dot mid">`):
        // `24 + "H"(16) + "2"(12) + "O, x"(16) + "2"(12) + ","(16) + dot.mid(12) + " text-top, "(16)`
        // Chromium places `span.dot.top` at x = 162.54; integer-ceiled Layout.getDesiredWidth drifted to 164+.
        val xDotTop = 24f +
            widthOf("H", 16f) +
            widthOf("2", 12f) +
            widthOf("O, x", 16f) +
            widthOf("2", 12f) +
            widthOf(",", 16f) +
            12f +
            widthOf(" text-top, ", 16f)
        assertEquals("dot.top x should match Chromium 162.54 without integer-ceil drift", 162.54f, xDotTop, 0.15f)
    }

    @Test
    @Config(qualifiers = "xhdpi")
    fun rtlMultilineParagraphStepsAtExactChromiumLineHeight() {
        val view = BakeText(RuntimeEnvironment.getApplication())
        // 2x xhdpi: 120dp x 90dp = 240px x 180px, lineHeight = 22dp (44px)
        view.layout(0, 0, 240, 180)
        view.applyText(
            "Alpha beta\nGamma delta\nEpsilon zeta",
            Color.BLACK,
            32f, // 16dp * 2x
            400,
            0,
            0, // ALIGN_NORMAL -> right-aligned in RTL
            lineHeightPx = 44f,
            direction = 1,
        )
        val bitmap = Bitmap.createBitmap(240, 180, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        fun lineCentroidY(bandTop: Int): Float {
            var ink = 0L
            var moment = 0L
            for (y in bandTop until bandTop + 44) for (x in 0 until bitmap.width) {
                val a = Color.alpha(bitmap.getPixel(x, y))
                ink += a
                moment += a * y
            }
            org.junit.Assert.assertTrue("expected ink in band $bandTop..${bandTop + 44}", ink > 0L)
            return moment.toFloat() / ink
        }
        val c0 = lineCentroidY(0)
        val c1 = lineCentroidY(44)
        val c2 = lineCentroidY(88)
        assertEquals("line 1 - line 0 step should equal 44px", 44f, c1 - c0, 1.5f)
        assertEquals("line 2 - line 1 step should equal 44px", 44f, c2 - c1, 1.5f)
        // Rightmost ink column on line 0 should sit near the right edge (240px), confirming RTL alignment.
        val rightCol = (0 until bitmap.width).last { x ->
            (0 until 44).any { y -> Color.alpha(bitmap.getPixel(x, y)) >= 128 }
        }
        org.junit.Assert.assertTrue("RTL line 0 should align flush right near 240px, got $rightCol", rightCol >= 232)
    }

    @Test
    @Config(qualifiers = "xhdpi")
    fun textMeasurementAndRenderingHonorContextLocaleOverrideForGposKerning() {
        val prev = java.util.Locale.getDefault()
        try {
            // Simulate a Korean device where default Locale.KOREA selects the KOR LangSys in
            // BakeParitySans GPOS and drops Latin kerning pairs (~+0.84dp on brand-note, +1.5dp on ifc.metrics).
            java.util.Locale.setDefault(java.util.Locale.KOREA)
            val base = RuntimeEnvironment.getApplication()
            val enCfg = android.content.res.Configuration(base.resources.configuration).apply {
                setLocale(java.util.Locale.US)
            }
            val enCtx = base.createConfigurationContext(enCfg)
            val enHost = BakeViewHost(
                context = enCtx,
                onDispatchEvent = { _, _, _, _ -> },
                onFireTimer = {},
                onFireRaf = { _, _ -> },
                onResolveFetch = { _, _, _, _, _ -> },
            )
            fun widthOf(s: String, size: Float): Float =
                java.lang.Float.intBitsToFloat((enHost.measureText(s, size, 400, 0, -1f) ushr 32).toInt())

            // Chromium measures "One .tsrx app on web, macOS and iOS" at 12px as 208.90625dp
            // (vs 209.75dp under ko_KR without Latin GPOS kerning).
            assertEquals(208.90625f, widthOf("One .tsrx app on web, macOS and iOS", 12f), 0.05f)
            // Inline `p.ifc.metrics` dot.top x stays at 162.54dp (vs 164.0dp under ko_KR).
            val xDotTop = 24f +
                widthOf("H", 16f) +
                widthOf("2", 12f) +
                widthOf("O, x", 16f) +
                widthOf("2", 12f) +
                widthOf(",", 16f) +
                12f +
                widthOf(" text-top, ", 16f)
            assertEquals(162.54f, xDotTop, 0.15f)

            // Verify BakeText drawing also honors en-US context locale under ko_KR process default.
            fun inkWidthPx(ctx: android.content.Context): Int {
                val tv = BakeText(ctx)
                tv.layout(0, 0, 460, 40)
                tv.applyText("One .tsrx app on web, macOS and iOS", Color.BLACK, 24f, 400, 1, 0)
                val bmp = Bitmap.createBitmap(460, 40, Bitmap.Config.ARGB_8888)
                tv.draw(Canvas(bmp))
                val cols = (0 until 460).filter { x -> (0 until 40).any { y -> Color.alpha(bmp.getPixel(x, y)) >= 64 } }
                return cols.last() - cols.first()
            }
            val enPx = inkWidthPx(enCtx)
            val koCfg = android.content.res.Configuration(base.resources.configuration).apply {
                setLocale(java.util.Locale.KOREA)
            }
            val koPx = inkWidthPx(base.createConfigurationContext(koCfg))
            org.junit.Assert.assertTrue(
                "en-US BakeText ($enPx px) should apply Latin GPOS kerning narrower than ko-KR ($koPx px)",
                enPx < koPx,
            )
        } finally {
            java.util.Locale.setDefault(prev)
        }
    }
}
