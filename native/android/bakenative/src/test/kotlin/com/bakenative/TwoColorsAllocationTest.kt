package com.bakenative

import android.graphics.Color
import com.bakenative.batch.DecodedTextRun
import com.bakenative.batch.DecodedTextRuns
import com.bakenative.batch.HostNodeKind
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Prints the bytes of a text update in two colors, for a table. It is not for landing. */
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
        for ((name, words) in listOf("one color" to listOf("Hello"), "two colors" to listOf("Hel", "lo"), "three colors" to listOf("H", "el", "lo"))) {
            val runs = words.map { DecodedTextRun(it, "", Color.BLACK, 400, fontSize = 16f, lineHeight = 24f) }
            val text = DecodedTextRuns(runs = runs)
            val apply = { views.setText(2, text) }
            println("BYTES $name: ${bytes { runs.last().argb = it; views.commit(apply) }}")
        }
        val nothing = {}
        assertEquals("a commit without a change", 0.0, bytes { views.commit(nothing) }, 0.0)
        assertEquals("SETUP: one object is seen", 16.0, bytes { kept = Any() }, 0.0)
    }
}
