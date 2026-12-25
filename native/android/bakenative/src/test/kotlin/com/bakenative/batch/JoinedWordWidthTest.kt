package com.bakenative.batch

import android.graphics.Color
import android.text.Layout
import com.bakenative.BakeText
import com.bakenative.BakeTextMeasurer
import com.bakenative.BakeView
import com.bakenative.BakeViewHost
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The core measures an Arabic word with a colored part as one text (`joined_doc_tests.rs`). Android draws it with a
 * span for each color, and the letters still join: it is as wide as that one text, and not as wide as its parts.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class JoinedWordWidthTest {
    private val root = BakeView(RuntimeEnvironment.getApplication())
    private val host = BakeViewHost(
        context = root.context,
        onDispatchEvent = { _, _, _, _ -> },
        onSetScrollOffset = { _, _, _ -> },
        onFireTimer = {},
        onFireRaf = { _, _ -> },
        onResolveFetch = { _, _, _, _, _ -> },
        onNativeCommit = {},
    ).also { it.rootViewProvider = { root } }
    private val density = root.resources.displayMetrics.density
    private val measurer = BakeTextMeasurer(density)

    private fun measured(text: String): Float =
        measurer.runAdvances("", text, SIZE, 400, italic = false, rtl = true, numeric = 0).take(text.length).sum() * density

    private fun drawn(vararg parts: String): Float {
        host.batchRegistry.commit {
            host.batchRegistry.createView(2, HostNodeKind.Text, 0)
            host.batchRegistry.setFrame(2, 0f, 0f, 240f, 60f)
        }
        val runs = parts.mapIndexed { i, part ->
            DecodedTextRun(part, "", if (i == 1) Color.RED else Color.BLACK, 400, fontSize = SIZE, lineHeight = 60f)
        }
        host.batchRegistry.setText(2, DecodedTextRuns(direction = 1, runs = runs))
        val view = host.resolveView(2) as BakeText
        return Layout.getDesiredWidth(checkNotNull(view.styledText), view.paint)
    }

    @Test
    fun aWordInTwoColorsIsAsWideAsTheOneTextThatIsMeasured() {
        // "بح" and "ث", "تح" and "ت", "مح" and "مد": the first two are wider than their parts, the last is narrower.
        for ((first, second) in listOf(
            "\u0628\u062D" to "\u062B", "\u062A\u062D" to "\u062A", "\u0645\u062D" to "\u0645\u062F",
        )) {
            val whole = measured(first + second)
            val parts = measured(first) + measured(second)
            assertTrue("SETUP: $first$second is $whole px, its parts $parts", abs(whole - parts) > 0.5f)
            assertEquals("$first$second", whole, drawn(first, second), 0.05f)
        }
    }

    private companion object {
        const val SIZE = 40f
    }
}
