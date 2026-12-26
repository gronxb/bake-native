package com.bakenative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.Layout
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import kotlin.math.abs
import kotlin.math.ceil
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * `WordsInTwoColors` in the text library of Robolectric. `JoinedWordWidthDeviceTest` asks that of the device, and
 * `joined_doc_tests.rs` holds what the core measures.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class JoinedWordWidthTest {
    private val context = RuntimeEnvironment.getApplication()
    private val density = context.resources.displayMetrics.density

    /** The view of [words] as a commit of the core makes it, in a box of one line that is [widthPx] wide. */
    private fun drawn(words: WordsInTwoColors, widthPx: Float): BakeText {
        val root = BakeView(context)
        val host = BakeViewHost(
            context = context,
            onDispatchEvent = { _, _, _, _ -> },
            onSetScrollOffset = { _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onNativeCommit = {},
        ).also { it.rootViewProvider = { root } }
        host.batchRegistry.commit {
            host.batchRegistry.createView(2, HostNodeKind.Text, 0)
            host.batchRegistry.setFrame(2, 0f, 0f, ceil(widthPx) / density, WordsInTwoColors.LINE_DP)
        }
        fun run(text: String, argb: Int, joins: Boolean) = DecodedTextRun(
            text, "", argb, 400, fontSize = WordsInTwoColors.SIZE_DP, lineHeight = WordsInTwoColors.LINE_DP,
            joinsPrevious = joins,
        )
        host.batchRegistry.setText(
            2,
            DecodedTextRuns(
                direction = if (words.joined) 1 else 0,
                runs = listOf(run(words.first, Color.BLACK, false), run(words.second, Color.RED, words.joined)),
            ),
        )
        return (host.resolveView(2) as BakeText).also {
            assertEquals("SETUP: the frame of ${words.text()}", ceil(widthPx).toInt(), it.width)
            it.draw(Canvas(Bitmap.createBitmap(it.width, it.height, Bitmap.Config.ARGB_8888)))
        }
    }

    /** Each word that is not drawn on one line, as wide as the core has measured it. */
    private fun wrong(all: List<WordsInTwoColors>): List<String> = all.mapNotNull { words ->
        val core = words.corePx(density)
        val view = drawn(words, core)
        val width = Layout.getDesiredWidth(checkNotNull(view.styledText), view.paint)
        val lines = checkNotNull(view.staticLayout).lineCount
        if (abs(width - core) <= 0.1f && lines == 1) null
        else "${words.text()}: $width px on $lines lines, the core has $core"
    }

    /** The letters join over the edge of the color, as in Chromium and on iOS. */
    @Test
    fun anArabicWordIsAsWideAsTheOneTextThatIsMeasured() {
        val same = WordsInTwoColors.ARABIC.filter { abs(it.corePx(density) - it.partsPx(density)) <= 1f }
        assertEquals("SETUP: as wide as their parts", emptyList<String>(), same.map { it.text() })
        assertEquals(emptyList<String>(), wrong(WordsInTwoColors.ARABIC))
    }

    /** Kerning and a letter for "fi" end at the edge of a color. */
    @Test
    fun aLatinWordIsAsWideAsItsParts() {
        assertEquals(emptyList<String>(), wrong(WordsInTwoColors.LATIN))
    }
}
