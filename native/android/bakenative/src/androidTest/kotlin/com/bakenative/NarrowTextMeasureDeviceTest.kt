package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Text in a box narrower than one character, from the core through this host's own measure (#532). `narrow_text_tests.rs`
 * and `NarrowTextTests.swift` have the same cases. The expected lines are the ones of Chromium 159.0.8154.6 at device
 * scale 1 and 3 (`docs/design/narrow-text/widths.html`). The core places the lines unless a word may
 * be cut (`anywhere`). Needs the JNI libraries.
 */
class NarrowTextMeasureDeviceTest {
    private class Case(val name: String, val css: String, val text: String, val lines: Int)

    private val cases = listOf(
        Case("two words", "", "Mina Kim", 2),
        Case("Korean", "", "한국 사람", 4),
        Case("a long word", "", "extraordinary", 1),
        Case("a long word that may be cut", "overflow-wrap: anywhere", "extraordinary", 13),
        Case("right to left", "direction: rtl", "שלום עולם", 2),
    )

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val density = activity.resources.displayMetrics.density

    private fun px(dp: Int) = (dp * density).toInt()

    @After
    fun finish() = instrumentation.runOnMainSync { activity.finish() }

    /** The texts in the order of the page, in a root that is smaller than the window and not at its corner. */
    private fun show(page: String): List<BakeText> {
        lateinit var root: BakeNativeRootView
        instrumentation.runOnMainSync {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            val size = FrameLayout.LayoutParams(px(280), px(300))
            size.leftMargin = px(24)
            size.topMargin = px(120)
            parent.addView(root, size)
            root.loadBundle(null, page.toByteArray(), 280f, 300f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        val texts = ArrayList<BakeText>()
        fun collect(view: View) {
            if (view is BakeText) texts.add(view)
            if (view is ViewGroup) for (i in 0 until view.childCount) collect(view.getChildAt(i))
        }
        instrumentation.runOnMainSync { collect(root) }
        return texts
    }

    /** What is wrong with the pieces that the core placed, or null. */
    private fun wrongPieces(case: Case, width: Float, view: BakeText): String? {
        val pieces = view.inlineFragments
        if (case.css.contains("anywhere")) return if (pieces.isEmpty()) null else "the core placed the lines"
        val lines = pieces.map { it.line }.distinct().size
        if (lines != case.lines) return "the core placed $lines lines, not ${case.lines}"
        val left = pieces.minOf { it.x }
        val right = pieces.maxOf { it.x + it.w }
        val sticksOut = if (case.css.contains("rtl")) left < -8f && right < width + 0.5f else abs(left) < 0.1f && right > 8f
        return if (sticksOut) null else "the lines go from $left to $right dp"
    }

    @Test
    fun narrowLinesBreakAsInChromium() {
        val rows = cases.flatMap { case -> listOf(0f, 0.3f, 0.6f).map { case to it } }
        val page = rows.joinToString("\n", postfix = "\n__bn.commit();") { (case, width) ->
            """
            (function () {
              var text = __bn.create(1);
              __bn.attr(text, "style", "position: absolute; left: 100px; top: 0; width: ${width}px; font-size: 16px; line-height: 20px; ${case.css}");
              __bn.text(text, "${case.text}");
              __bn.insert(__bn.root(), text, null);
            })();
            """.trimIndent()
        }
        val views = show(page)
        assertEquals("SETUP: the texts of the page", rows.map { it.first.text }, views.map { it.textValue })
        var wrong = emptyList<String>()
        instrumentation.runOnMainSync {
            wrong = rows.zip(views).flatMap { (row, view) ->
                val (case, width) = row
                val high = view.height / density
                val height = if (abs(high - case.lines * 20f) < 1f) null else "$high dp high, not ${case.lines * 20}"
                listOfNotNull(height, wrongPieces(case, width, view)).map { "${case.name} at $width dp: $it" }
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
