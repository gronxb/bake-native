package com.bakenative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.widget.FrameLayout
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.applyBatchText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val FAMILY = "Arabic"
private const val LINE = 60f

/**
 * A word of joined letters with a color inside, wider than its line, with `overflow-wrap: anywhere` or `break-word`. The
 * core gives such a text no pieces, so this host breaks its lines. It has to cut the word where the core cuts it, or the
 * lines do not fit the box (`joined_cut_tests.rs`).
 *
 * The letters per line are those of Chromium 159.0.8154.6 with the same font, at scale 3, with and without the color
 * (`docs/design/cut-words/joined.cjs`). This proves nothing about Android 9, which has a text library of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "xxhdpi",
    shadows = [ShadowNativeRoot::class],
    instrumentedPackages = ["com.bakenative"],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class JoinedWordCutTest {
    @get:Rule val core = CoreFontAnswers()

    private val parts = listOf(
        "\u0645\u062D\u0645\u062D", "\u062C\u062D\u0645\u0633\u062D", "\u0645\u0628\u062D\u0645\u062D",
    )

    @Test
    fun aJoinedWordWithAColorIsCutAsInChromium() {
        val controller = Robolectric.buildActivity(Activity::class.java).setup()
        val activity = controller.get()
        val window = FrameLayout(activity).also { activity.setContentView(it) }
        val root = FontRoot(activity, window).load(fontBundle(BundleFace(FAMILY, parityFontFile("Arabic"))))
        try {
            val found = listOf(100, 120).associateWith { lettersPerLine(root, it) }
            assertEquals(mapOf(100 to listOf(4, 3, 4, 3), 120 to listOf(4, 4, 5, 1)), found)
        } finally {
            root.close()
            controller.pause().stop().destroy()
            NativeCalls.reset()
        }
    }

    /** The view gets the box that the core makes in both cases, four lines high. */
    private fun lettersPerLine(root: FontRoot, widthDp: Int): List<Int> {
        val view = root.mixed
        val density = view.resources.displayMetrics.density
        assertEquals("SETUP: the density of the picture of Chromium", 3f, density, 0f)
        val runs = parts.mapIndexed { i, text ->
            DecodedTextRun(
                text = text, fontFamily = FAMILY, argb = if (i == 1) Color.RED else Color.BLACK, weight = 400,
                fontSize = 40f, lineHeight = LINE, joinsPrevious = i > 0,
            )
        }
        root.host.applyBatchText(view, DecodedTextRuns(runs = runs))
        view.layout(0, 0, (widthDp * density).toInt(), (4 * LINE * density).toInt())
        view.draw(Canvas(Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)))
        assertFalse("SETUP: no pieces from the core", view.hasInlinePaint)
        val layout = checkNotNull(view.staticLayout) { "SETUP: this host broke the lines" }
        return (0 until layout.lineCount).map { layout.getLineEnd(it) - layout.getLineStart(it) }
    }
}
