package com.bakenative

import android.graphics.Color
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Prints the bytes of a text update in several colors and of a move, for a table. It is not for landing. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class TwoColorsAllocationTest {
    private val bean = allocationCounter()
    private var kept: Any? = null

    /** A function type would make an Integer for each number. */
    private fun interface Change {
        fun make(i: Int)
    }

    private fun bytes(change: Change): Double {
        fun run(count: Int) {
            var i = 0
            while (i < count) change.make(i++)
        }
        repeat(10) { run(2_000) }
        return (0 until 5).minOf {
            val start = bean.currentThreadAllocatedBytes
            run(1_000)
            bean.currentThreadAllocatedBytes - start
        } / 1_000.0
    }

    @Test
    fun bytesOfATextUpdate() {
        val root = BakeView(RuntimeEnvironment.getApplication())
        val host = BakeViewHost(
            context = root.context,
            onDispatchEvent = { _, _, _, _ -> },
            onSetScrollOffset = { _, _, _ -> },
            onFireTimer = {},
            onFireRaf = { _, _ -> },
            onResolveFetch = { _, _, _, _, _ -> },
            onNativeCommit = {},
        ).also { it.rootViewProvider = { root } }
        val views = host.batchRegistry
        views.commit { views.createView(2, HostNodeKind.Text, 0) }
        val rows = listOf(
            Triple("one color", listOf("Hello"), false),
            Triple("two colors, apart", listOf("Hel", "lo"), false),
            Triple("three colors, apart", listOf("H", "el", "lo"), false),
            Triple("two colors, joined", listOf("\u0645", "\u062D\u0645\u062F"), true),
            Triple("three colors, joined", listOf("\u0645", "\u062D\u0645", "\u062F"), true),
        )
        for ((name, words, joined) in rows) {
            val runs = words.mapIndexed { i, word ->
                DecodedTextRun(word, "", Color.BLACK, 400, fontSize = 16f, lineHeight = 24f, joinsPrevious = joined && i > 0)
            }
            val text = DecodedTextRuns(runs = runs)
            val apply = { views.setText(2, text) }
            println("BYTES $name: ${bytes { runs.last().argb = it; views.commit(apply) }}")
        }
        // A paragraph with pieces that only moves by a fraction of a device pixel.
        val piece = BakeInlineTextFragment(w = 40f, h = 18f, baseline = 14f, ascent = 14f, descent = 4f, utf16End = 3)
        val text = DecodedTextRuns(runs = listOf("Hel", "lo").map { DecodedTextRun(it, "", Color.BLACK, 400, fontSize = 16f, lineHeight = 24f) })
        views.commit {
            views.setText(2, text)
            views.applyPaint(2, DecodedPaint(opacity = 1f, inlineFragments = arrayListOf(piece, piece.copy(x = 60f, runIndex = 1, utf16End = 2))))
        }
        val view = host.resolveView(2) as BakeText
        assertEquals("SETUP: drawn in pieces", true, view.hasInlinePaint)
        var top = 0f
        val move = { views.setTextInsets(2, top, 0f, 0f, 0f, true) }
        println("BYTES a move by a fraction: ${bytes { top = (it and 1) * 0.25f; views.commit(move) }}")
        assertEquals("SETUP: it moved", 0.25f * view.density, view.insetTopPx, 0.001f)
        val nothing = {}
        assertEquals("a commit without a change", 0.0, bytes { views.commit(nothing) }, 0.0)
        assertEquals("SETUP: one object is seen", 16.0, bytes { kept = Any() }, 0.0)
    }
}
