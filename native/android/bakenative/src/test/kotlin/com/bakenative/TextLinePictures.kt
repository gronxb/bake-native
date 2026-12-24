package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import java.io.File
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Not for `main`. Pictures of wrapped texts for #1008, for a reader: one PNG for each text and screen in the folder
 * BAKE_TEXT_PICTURES. The same file runs on #950 and on #1008. The blue area is the content box.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextLinePictures {
    private class Case(val name: String, val text: String, val align: Int = 0, val direction: Int = 0, val decoration: Int = 0)

    private val latin = "Each line of this text ends at a space, and the last one is short."
    private val hebrew = "שלום עולם, זוהי פסקה ארוכה שנשברת על פני כמה שורות בתוך כרטיס צר."
    private val cases = listOf(
        Case("right-to-left", hebrew, direction = 1),
        Case("justified", latin, align = 3),
        Case("underlined", latin, decoration = 1),
        Case("right-to-left-underlined", hebrew, direction = 1, decoration = 1),
        Case("justified-underlined", latin, align = 3, decoration = 1),
        Case("justified-struck", latin, align = 3, decoration = 2),
    )

    @get:Rule val core = CoreFontAnswers()

    private val fonts: File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "tests/e2e/parity5/fonts") }
        .first { it.isDirectory }

    @Before
    fun parityFonts() {
        BakeFontRegistry.replaceManifestFontFaces(
            listOf("BakeParitySans-Regular.ttf" to 0..0x7f, "BakeParityHebrew-Regular.ttf" to 0x590..0x5ff)
                .map { (file, range) ->
                    BakeFontFaceRule(
                        family = "Two Files", familyLower = "two files", weightMin = 400, weightMax = 400,
                        italic = false, unicodeRanges = listOf(range), file = File(fonts, file), assetPath = null,
                        assets = null, isVariable = false,
                    )
                },
        )
    }

    @After
    fun systemFont() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    @Test
    fun draw() {
        val folder = System.getenv("BAKE_TEXT_PICTURES")
        assumeTrue("BAKE_TEXT_PICTURES names no folder", !folder.isNullOrEmpty())
        for (dpi in listOf(320, 420)) {
            RuntimeEnvironment.setQualifiers("+${dpi}dpi")
            val density = RuntimeEnvironment.getApplication().resources.displayMetrics.density
            for (case in cases) {
                val pixels = picture(case, density)
                val file = File(folder, "${case.name}-api${android.os.Build.VERSION.SDK_INT}-${dpi}dpi.png")
                file.parentFile!!.mkdirs()
                file.outputStream().use { assertTrue(pixels.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            }
        }
    }

    /** 16px text in a 24px line, 220px wide, with 10px of white around it. */
    private fun picture(case: Case, density: Float): Bitmap {
        val inset = 10 * density
        val width = (240 * density).toInt()
        val height = (140 * density).toInt()
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.applyText(
            str = case.text, argb = Color.BLACK, fontSizePx = 16 * density, weight = 400, maxLines = 0,
            textAlign = case.align, textDecoration = case.decoration, textOverflow = 0, direction = case.direction,
            lineHeightPx = 24 * density, insetTopPx = inset, insetRightPx = inset, insetBottomPx = inset,
            insetLeftPx = inset,
        )
        view.applyTextExtras("Two Files", FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, width, height)
        val pixels = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(pixels)
        canvas.drawColor(Color.WHITE)
        val area = android.graphics.Paint().apply { color = 0xffe3edff.toInt() }
        canvas.drawRect(inset, inset, width - inset, height - inset, area)
        view.drawBakeText(canvas)
        return pixels
    }
}
