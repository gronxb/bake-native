package com.bakenative

import android.graphics.Canvas
import android.os.Build
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The bytes that one new text makes on the Java heap until it is drawn, Android's and Robolectric's own included. The same file runs
 * on `main` and on the new side; the lines that start with `BYTES` are compared. It has no limit of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34], qualifiers = "w411dp-h891dp-420dpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextFirstDrawAllocationTest {
    private val bean = allocationCounter()

    @Test
    fun aNewLabel() = weigh(CountedText.LABEL)

    @Test
    fun aNewWrappedText() = weigh(CountedText.WRAPPED)

    @Test
    fun aNewRowOfTheList() = weigh(CountedText.ROW)

    /** Rounds of 60 texts, each text once. The lowest round counts: a round in which a class is loaded or an array grows costs more. */
    private fun weigh(kind: CountedText) {
        val host = countedHost()
        val rounds = List(12) { round -> bytesOf(host, kind, round * TEXTS) }.drop(4)
        val steps = NAMES.indices.map { step -> rounds.minOf { it[step] } / TEXTS }
        println("BYTES api=${Build.VERSION.SDK_INT} $kind: " + NAMES.zip(steps).joinToString { (name, bytes) -> "$name $bytes" })
        // The same texts, drawn once more with an object beside each drawing.
        val planted = rounds.minOf { it.last() } / TEXTS
        assertEquals("SETUP: 16 B more in each drawing are seen", 16.0, (planted - steps.last()).toDouble(), 1.0)
    }

    private fun bytesOf(host: BakeViewHost, kind: CountedText, from: Int): List<Long> {
        val pages = List(TEXTS) { TextOnAPage(host, kind, from + it) }
        val canvases = pages.map { Canvas(it.pixels) }
        fun weighed(step: (Int) -> Unit): Long {
            val before = bean.currentThreadAllocatedBytes
            var i = 0
            while (i < TEXTS) step(i++)
            return bean.currentThreadAllocatedBytes - before
        }
        return listOf(
            weighed { pages[it].measure() },
            weighed { pages[it].mount() },
            weighed { pages[it].draw(canvases[it]) },
            weighed { pages[it].draw(canvases[it]) },
            weighed {
                pages[it].draw(canvases[it])
                kept = Any()
            },
        )
    }

    @Volatile private var kept: Any? = null

    private companion object {
        const val TEXTS = 60
        val NAMES = listOf("measure", "mount", "first draw", "draw again")
    }
}
