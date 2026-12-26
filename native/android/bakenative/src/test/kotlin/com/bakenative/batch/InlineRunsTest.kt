package com.bakenative.batch

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.text.Spanned
import android.text.TextPaint
import android.text.style.CharacterStyle
import android.text.style.MetricAffectingSpan
import com.bakenative.BakeInlineBoxPaint
import com.bakenative.BakeInlineTextFragment
import com.bakenative.BakeText
import com.bakenative.BakeView
import com.bakenative.BakeViewHost
import com.bakenative.ensureLayout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * A text of several runs keeps either the runs of its pieces or one styled string, not both.
 * A commit that changes the pieces writes into the objects the view already has.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InlineRunsTest {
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
    private val registry = host.batchRegistry
    private val sink = BakeCommitBatchApplier(registry)
    private val text: BakeText

    init {
        registry.commit {
            registry.createView(2, HostNodeKind.Text, 0)
            registry.setFrame(2, 0f, 0f, 240f, 24f)
        }
        text = host.resolveView(2) as BakeText
    }

    private fun send(vararg words: Pair<String, Int>) = registry.setText(
        2, DecodedTextRuns(runs = words.map { (word, argb) -> DecodedTextRun(word, "", argb, 400, fontSize = 16f, lineHeight = 24f) }),
    )

    /** One piece for each of `lengths`, or no inline paint. */
    private fun paint(vararg lengths: Int) = registry.applyPaint(
        2,
        DecodedPaint(
            opacity = 1f,
            inlineFragments = lengths.withIndex().mapTo(ArrayList()) { (i, length) ->
                BakeInlineTextFragment(i * 60f, 0f, 50f, 24f, i, false, false, 17f, 15f, 4f, 0, length, 0)
            },
        ),
    )

    /** What the layout draws: the text and the color of each run. */
    private fun laidOut(): Pair<String, List<Int>> {
        val source = text.ensureLayout(1000f).text as Spanned
        val colors = source.getSpans(0, source.length, CharacterStyle::class.java)
            .filter { it !is MetricAffectingSpan }
            .sortedBy(source::getSpanStart)
            .map { TextPaint().also(it::updateDrawState).color }
        return source.toString() to colors
    }

    private fun draw() = text.draw(Canvas(Bitmap.createBitmap(800, 200, Bitmap.Config.ARGB_8888)))

    @Test
    fun aTextWithoutAPillKeepsOnlyItsStyledString() {
        send("Hi " to Color.BLACK, "one" to Color.RED)
        assertTrue("${text.inlineRuns}", text.inlineRuns.isEmpty())
        assertEquals("Hi one" to listOf(Color.BLACK, Color.RED), laidOut())
    }

    @Test
    fun aPillThatAppearsDrawsFromTheRuns() {
        send("Hi " to Color.BLACK, "one" to Color.RED)
        // Core sends the paint first, then the unchanged runs again.
        paint(3, 3)
        send("Hi " to Color.BLACK, "one" to Color.RED)
        assertEquals(listOf("Hi ", "one"), text.inlineRuns.map { it.text })
        draw()
        assertEquals(listOf("Hi " to Color.BLACK, "one" to Color.RED), text.preparedInlineFragments.map { it.text to it.argb })
        assertNull(text.styledText)
    }

    @Test
    fun aPillThatDisappearsWithoutANewTextLeavesTheStyledString() {
        paint(3, 3)
        send("Hi " to Color.BLACK, "one" to Color.RED)
        draw()
        paint()
        assertTrue("${text.inlineRuns}", text.inlineRuns.isEmpty())
        assertEquals("Hi one" to listOf(Color.BLACK, Color.RED), laidOut())
    }

    @Test
    fun aTextThatChangesUnderThePillIsDrawnAndIsLeftWhenThePillGoes() {
        paint(3, 3)
        send("Hi " to Color.BLACK, "one" to Color.RED)
        draw()
        paint(3, 6)
        send("Hi " to Color.BLACK, "longer" to Color.BLUE)
        draw()
        assertEquals(listOf("Hi " to Color.BLACK, "longer" to Color.BLUE), text.preparedInlineFragments.map { it.text to it.argb })
        paint()
        assertEquals("Hi longer" to listOf(Color.BLACK, Color.BLUE), laidOut())
    }

    @Test
    fun aPillThatGoesInTheCommitThatChangesTheTextLeavesTheNewText() {
        paint(3, 3)
        send("Hi " to Color.BLACK, "one" to Color.RED)
        draw()
        // One commit: core sends the paint first, while the view still has the old runs.
        paint()
        send("Hi " to Color.BLACK, "longer" to Color.BLUE)
        draw()
        assertEquals("Hi longer" to listOf(Color.BLACK, Color.BLUE), laidOut())
    }

    @Test
    fun aSingleRunAfterThePillLeavesNoOldStyle() {
        paint(3, 3)
        send("Hi " to Color.BLACK, "one" to Color.RED)
        paint()
        send("plain" to Color.BLACK)
        assertNull(text.styledText)
        assertEquals("plain", text.ensureLayout(1000f).text.toString())
    }

    /** One paint record with one box and one piece, each `w` wide. */
    private fun record(w: Float): ByteBuffer = ByteBuffer.allocateDirect(8 + 32 + 2 * 64).order(ByteOrder.nativeOrder()).apply {
        putInt(12, OP_APPLY_PAINT)
        putInt(16, 2)
        putInt(24, 2)
        putFloat(32, 1f)
        val box = 40
        putInt(box, 11)
        putInt(box + 4, 255 shl 8)
        putFloat(box + 24, w)
        putFloat(box + 28, 24f)
        putInt(box + 32, Color.GREEN)
        val piece = box + 64
        putInt(piece, 12)
        putFloat(piece + 24, w)
        putFloat(piece + 28, 24f)
        putFloat(piece + 32, 17f)
        putInt(piece + 56, 3)
    }

    @Test
    fun aCommitThatChangesThePillWritesIntoTheSameObjects() {
        val decoder = BakePaintApplier()
        fun commit(w: Float, word: String, argb: Int) {
            decoder.record(record(w), 8, 8 + 32 + 2 * 64, sink)
            send("Hi " to Color.BLACK, word to argb)
        }
        commit(30f, "one", Color.RED)
        val box = text.inlineBoxes.single()
        val piece = text.inlineFragments.single()
        val runs = text.inlineRuns.toList()
        commit(50f, "longer", Color.BLUE)
        assertSame(box, text.inlineBoxes.single())
        assertSame(piece, text.inlineFragments.single())
        assertEquals(2, text.inlineRuns.size)
        runs.zip(text.inlineRuns).forEach { (before, after) -> assertSame(before, after) }
        assertEquals(50f, box.w)
        assertEquals(50f, piece.w)
        assertEquals("longer" to Color.BLUE, runs[1].text to runs[1].argb)
    }

    @Test
    fun twoTextsDoNotShareTheirPills() {
        registry.commit {
            registry.createView(3, HostNodeKind.Text, 0)
            registry.setFrame(3, 0f, 0f, 240f, 24f)
        }
        val other = host.resolveView(3) as BakeText
        val decoder = BakePaintApplier()
        decoder.record(record(30f), 8, 8 + 32 + 2 * 64, sink)
        decoder.record(record(50f).putInt(16, 3), 8, 8 + 32 + 2 * 64, sink)
        assertEquals(listOf(30f, 50f), listOf(text, other).map { it.inlineBoxes.single().w })
        assertEquals(listOf(30f, 50f), listOf(text, other).map { it.inlineFragments.single().w })
    }

    @Test
    fun fewerPiecesAndThenMoreAreAllDrawn() {
        for (words in listOf(listOf("a", "bb", "ccc"), listOf("dd"), listOf("e", "ff", "g", "hh"))) {
            paint(*words.map { it.length }.toIntArray())
            send(*words.map { it to Color.BLACK }.toTypedArray())
            draw()
            assertEquals(words, text.preparedInlineFragments.map { it.text })
        }
    }

    @Test
    fun aChangedBoxIsPreparedAgain() {
        fun box(argb: Int) = registry.applyPaint(
            2,
            DecodedPaint(
                opacity = 1f,
                inlineBoxes = arrayListOf(
                    BakeInlineBoxPaint(
                        0f, 0f, 50f, 24f, argb, 0, 0, 0, 0, 0f, 0f, 0f, 0f, 0, 0f, 0f, 0f, 0f, 1f, 0, false,
                    ),
                ),
            ),
        )
        fun pixel(): Int = Bitmap.createBitmap(800, 200, Bitmap.Config.ARGB_8888).also { text.draw(Canvas(it)) }.getPixel(5, 5)
        box(Color.GREEN)
        assertEquals(Color.GREEN, pixel())
        box(Color.BLUE)
        assertEquals(Color.BLUE, pixel())
    }
}
