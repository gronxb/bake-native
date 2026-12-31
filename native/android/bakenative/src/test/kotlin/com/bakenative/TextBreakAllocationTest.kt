package com.bakenative

import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Breaking a text into lines makes no object of ours beside Android's layout. Each text that wraps is broken once when it
 * is measured and once before it is drawn, so an object here would be made twice for each new text.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28, 34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextBreakAllocationTest {
    @Volatile private var kept: Any? = null
    private val bean = allocationCounter()

    /** The bytes of one [work]; the lowest of five rounds counts. */
    private fun bytes(work: () -> Unit): Double {
        fun run() {
            var i = 0
            while (i < 200) {
                work()
                i++
            }
        }
        repeat(10) { run() }
        return List(5) {
            val before = bean.currentThreadAllocatedBytes
            run()
            bean.currentThreadAllocatedBytes - before
        }.min() / 200.0
    }

    @Test
    fun theSettingsOfALayoutMakeNoObject() {
        val text = "some words that need more than one line"
        val paint = TextPaint().apply { textSize = 20f }
        val units = BakeTextLineBreaker.widthUnits(100.0)
        val limit = text.length
        assertTrue("SETUP: the text wraps", BakeTextLineBreaker.breakLines(text, paint, units, whole = false).lineCount > 1)

        val android = bytes {
            paint.textSize = 20f * BakeTextLineBreaker.LAYOUT_SCALE
            kept = StaticLayout.Builder.obtain(text, 0, text.length, paint, units)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setIncludePad(false)
                .setMaxLines(limit)
                .build()
            paint.textSize = 20f
        }
        val ours = bytes { kept = BakeTextLineBreaker.breakLines(text, paint, units, whole = false) { setMaxLines(limit) } }
        val planted = bytes {
            kept = BakeTextLineBreaker.breakLines(text, paint, units, whole = false) { setMaxLines(limit) }
            kept = Any()
        }
        val measured = "Android $android B, ours $ours B, ours and one object $planted B"
        println("break, $measured")
        // First, so that a red line below never comes from a counter that sees nothing.
        assertEquals("SETUP: one object of 16 B is seen, $measured", 16.0, planted - ours, 0.5)
        assertEquals("bytes our code adds to one layout, $measured", 0.0, ours - android, 0.5)
    }
}
