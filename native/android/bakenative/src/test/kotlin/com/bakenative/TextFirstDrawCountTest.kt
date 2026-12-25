package com.bakenative

import android.os.Build
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What one new text costs until it is drawn: layouts, widths and calls. The same file runs on `main` and on the new side; the lines
 * that start with `COUNT` are compared. It has no limit of its own.
 */
@RunWith(RobolectricTestRunner::class)
@Config(
    sdk = [28, 34],
    qualifiers = "w411dp-h891dp-420dpi",
    shadows = [ShadowCountedLayouts::class, ShadowCountedWidths::class],
)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextFirstDrawCountTest {
    @Test
    fun aNewLabel() = count(CountedText.LABEL, 60..60)

    /** 100 labels, as the page shows them: more lines than a host keeps. */
    @Test
    fun allLabelsOfOneRemount() = count(CountedText.LABEL, 100..199)

    /** The six numbers of words that the page has, 5 to 10. */
    @Test
    fun aNewWrappedText() {
        for (at in 60..65) count(CountedText.WRAPPED, at..at)
    }

    @Test
    fun allWrappedTextsOfOneRemount() = count(CountedText.WRAPPED, 24..47)

    @Test
    fun aNewRowOfTheList() {
        for (at in 60..65) count(CountedText.ROW, at..at)
    }

    /** All texts are measured, then all are mounted, then all are drawn, as in one commit and its frame. */
    private fun count(kind: CountedText, texts: IntRange) {
        val host = countedHost()
        val asked = Asked()
        countPaintOf(host.measurer, asked)
        val lines = host.measurer.lines
        val pages = texts.map { TextOnAPage(host, kind, it) }
        for (page in pages) countPaintOf(page.view, asked)
        val canvases = pages.map { CountingCanvas(it.pixels, asked) }
        fun now() = listOf(
            ShadowCountedLayouts.built, lines.shapeCount, asked.widths + ShadowCountedWidths.asked, asked.paint, asked.texts, asked.canvas,
        )
        var before = now()
        fun step(name: String): List<Int> {
            val after = now()
            val spent = after.zip(before) { a, b -> a - b }
            before = after
            println(
                "COUNT api=${Build.VERSION.SDK_INT} $kind texts=${pages.size} words=${pages.sumOf { it.text.count { c -> c == ' ' } + 1 }} $name: " +
                    NAMES.zip(spent).joinToString { (what, count) -> "$what $count" },
            )
            return spent
        }
        for (page in pages) page.measure()
        val measured = step("measure")
        for (page in pages) page.mount()
        step("mount")
        for (i in pages.indices) pages[i].draw(canvases[i])
        val drawn = step("first draw")
        for (i in pages.indices) pages[i].draw(canvases[i])
        step("draw again")
        val label = kind == CountedText.LABEL
        assertTrue("SETUP: the counting canvas saw every text", drawn[4] >= pages.size)
        assertTrue("SETUP: the measures are counted", measured[1] + measured[2] >= pages.size)
        assertEquals("SETUP: a label is one line", listOf(label), pages.map { it.view.canUseDirectSingleLine }.distinct())
        if (label) return
        assertTrue("SETUP: 2 to 4 lines", pages.all { checkNotNull(it.view.staticLayout).lineCount in 2..4 })
        assertTrue("SETUP: the layouts are counted", measured[0] >= pages.size && drawn[0] >= pages.size)
    }

    private companion object {
        val NAMES = listOf("layouts", "shaped lines", "widths", "paint calls", "text draws", "canvas calls")
    }
}
