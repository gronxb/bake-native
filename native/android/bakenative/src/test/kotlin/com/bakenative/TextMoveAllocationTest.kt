package com.bakenative

import android.graphics.Color
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * A commit that moves a paragraph with pieces by a fraction of a device pixel makes no object of ours: the pieces stay
 * and only the insets are new. Robolectric allocates in Android's own `invalidate`, so the bytes are compared with that
 * call on the same view. `CommitAllocationDeviceTest` counts such a commit on a device, where that call costs nothing.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
class TextMoveAllocationTest {
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    /** The bytes of one [change]; the lowest of five rounds counts. */
    private fun bytes(change: (Int) -> Unit): Double {
        fun run(count: Int) {
            var i = 0
            // One of two small numbers: Kotlin makes no object for them.
            while (i < count) change(i++ and 1)
        }
        repeat(10) { run(2_000) }
        return (0 until 5).minOf {
            val before = bean.currentThreadAllocatedBytes
            run(1_000)
            bean.currentThreadAllocatedBytes - before
        } / 1_000.0
    }

    @Test
    fun aMoveByAFractionOfAPixelCostsWhatInvalidateCosts() {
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
        fun run(text: String, argb: Int) = DecodedTextRun(text, "", argb, 400, fontSize = 16f, lineHeight = 24f)
        val first = BakeInlineTextFragment(w = 40f, h = 18f, baseline = 14f, ascent = 14f, descent = 4f, utf16End = 3)
        val second = first.copy(x = 60f, runIndex = 1, utf16End = 2)
        views.commit {
            views.createView(2, HostNodeKind.Text, 0)
            views.setText(2, DecodedTextRuns(runs = listOf(run("Hel", Color.BLACK), run("lo", Color.RED))))
            views.applyPaint(2, DecodedPaint(opacity = 1f, inlineFragments = arrayListOf(first, second)))
        }
        val view = host.resolveView(2) as BakeText
        assertTrue("SETUP: drawn in pieces", view.hasInlinePaint)

        var top = 0f
        val move = { views.setTextInsets(2, top, 0f, 0f, 0f, true) }
        val android = bytes { view.invalidate() }
        val moved = bytes {
            top = it * 0.25f
            views.commit(move)
        }
        assertEquals("SETUP: the last move reached the view", 0.25f * view.density, view.insetTopPx, 0.001f)
        val planted = bytes {
            top = it * 0.25f
            views.commit(move)
            kept = Any()
        }
        val measured = "invalidate() $android B, a move $moved B, a move and one object $planted B"
        println("move of a paragraph with pieces, $measured")
        assertEquals("SETUP: one object of 16 B in each commit is seen, $measured", 16.0, planted - moved, 0.0)
        assertEquals("our bytes in one move, $measured", 0.0, moved - android, 0.0)
    }
}
