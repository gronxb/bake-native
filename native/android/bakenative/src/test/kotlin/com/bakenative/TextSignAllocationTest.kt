package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A commit to a text that ends in a sign makes no object for the sign. A new color can allocate in Android's own
 * methods, so the same commit is measured on a text that has no sign.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextSignAllocationTest {
    @get:Rule val core = CoreFontAnswers()

    @Volatile private var kept: Any? = null
    @Volatile private var color = 0
    private val bean = allocationCounter()

    // Its family needs a font of its own for the sign, and letter spacing keeps the sign apart from the text.
    @Before
    fun fonts() = BakeFontRegistry.replaceManifestFontFaces(
        listOf(
            BakeFontFaceRule(
                family = "Sign cost", familyLower = "sign cost", weightMin = 400, weightMax = 400, italic = false,
                unicodeRanges = listOf(0..0x7f), file = repositoryFile("tests/e2e/parity5/fonts/BakeParitySans-Regular.ttf"),
                assetPath = null, assets = null, isVariable = false,
            ),
        ),
    )

    @After
    fun noFonts() = BakeFontRegistry.replaceManifestFontFaces(emptyList())

    private fun BakeText.commit(sign: Int, argb: Int) = applyText(
        str = "HHHHHHHHHHHHHHHH", argb = argb, fontSizePx = 40f, weight = 400, maxLines = 1, textAlign = 0,
        textOverflow = sign, letterSpacingPx = 2f,
    )

    private fun text(sign: Int, shown: String): BakeText {
        val view = BakeText(RuntimeEnvironment.getApplication())
        view.commit(sign, Color.BLACK)
        view.applyTextExtras("Sign cost", FONT_SYNTHESIS_ALL, "")
        view.applyFrame(0, 0, 200, 60)
        view.drawBakeText(Canvas(Bitmap.createBitmap(200, 60, Bitmap.Config.ARGB_8888)))
        val drawn = (view.staticLayout?.text ?: view.textValue).toString()
        assertTrue("SETUP: \"$drawn\" ends in \"$shown\"", drawn.endsWith(shown))
        return view
    }

    /** The bytes of one [commit]; the lowest of five rounds counts. */
    private fun bytes(commit: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) {
                commit(i)
                i++
            }
        }
        repeat(10) { run(500) }
        var lowest = Long.MAX_VALUE
        repeat(5) {
            val before = bean.currentThreadAllocatedBytes
            run(500)
            lowest = minOf(lowest, bean.currentThreadAllocatedBytes - before)
        }
        return lowest / 500.0
    }

    private fun assertNoObject(name: String, argb: (Int) -> Int) {
        val whole = text(0, "H")
        // This side has only the "…", for every value but 0.
        val cut = text(1, "\u2026")
        val asked = core.questions
        val without = bytes { whole.commit(0, argb(it)) }
        val with = bytes { cut.commit(1, argb(it)) }
        val planted = bytes {
            cut.commit(1, argb(it))
            kept = Any()
        }
        val measured = "without a sign $without B, with a sign $with B, with a sign and one object $planted B"
        // The answers of the rule are objects too, so no commit may ask for a font again.
        assertEquals("SETUP: a commit asks the core for no font", asked, core.questions)
        println("commit of $name, $measured")
        // Each part alone: the loop of this test with its color, and the two calls into Android that a new color makes.
        val loop = bytes { color = argb(it) }
        val setColor = bytes { cut.paint.color = argb(it) } - loop
        val invalidate = bytes { color = argb(it); cut.invalidate() } - loop
        println("parts of $name: this loop $loop B, Paint.setColor $setColor B, View.invalidate $invalidate B, all of the commit but the loop ${with - loop} B")
        assertEquals("SETUP: one object of 16 B in each commit is seen, $measured", 16.0, planted - with, 0.5)
        assertEquals("bytes the sign adds to one commit, $measured", 0.0, with - without, 0.5)
    }

    @Test
    fun aCommitOfTheSameValues() = assertNoObject("the same values") { Color.BLACK }

    @Test
    fun aCommitOfANewColor() = assertNoObject("a new color") { if (it % 2 == 0) Color.BLACK else Color.DKGRAY }
}
