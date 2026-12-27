package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The core says how narrow a text can get, and Android breaks its lines. Both have to know the same places: a text in a box of
 * its min-content width has the lines of Chromium 159.0.8154.6 (16px monospace, device scale 1 and 3), and no piece is cut.
 * `MinContentLinesTests` has the same texts on iOS. In a root that is smaller than the window and not at its corner. Needs the
 * JNI libraries.
 */
class MinContentLinesDeviceTest {
    private class Case(val wordBreak: String, val text: String, vararg val lines: String)

    private val cases = listOf(
        Case("normal", "-12345", "-12345"),
        Case("normal", "−5", "−5"),
        Case("normal", "가。", "가。"),
        Case("normal", "…가", "…", "가"),
        Case("normal", "a–b", "a–", "b"),
        Case("normal", "😀😀", "😀", "😀"),
        Case("normal", "가-나", "가-", "나"),
        Case("break-all", "$64,231.50", "$6", "4,", "23", "1.", "50"),
        Case("break-all", "가-나", "가-", "나"),
    )

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val density = activity.resources.displayMetrics.density
    private var root: BakeNativeRootView? = null

    private fun px(dp: Int) = (dp * density).roundToInt()

    /** A failure on the main thread would end the process, so it is thrown here. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return checkNotNull(result).getOrThrow()
    }

    @After
    fun finish() = main {
        root?.destroy()
        activity.finish()
    }

    private fun texts(view: View): List<BakeText> = when (view) {
        is BakeText -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
        else -> emptyList()
    }

    /** All cases on one page, each in its own place. */
    private fun show() {
        val nodes = cases.withIndex().joinToString("\n") { (n, case) ->
            val place = "position: absolute; left: ${10 + 60 * (n % 4)}px; top: ${10 + 110 * (n / 4)}px; "
            val font = "font-family: monospace; font-size: 16px; line-height: 20px; color: #000000; "
            """
            var text = __bn.create(1);
            __bn.attr(text, "style", "$place${font}width: min-content; word-break: ${case.wordBreak}");
            __bn.text(text, "${case.text}");
            __bn.insert(__bn.root(), text, null);
            """.trimIndent()
        }
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity).also {
                val place = FrameLayout.LayoutParams(px(260), px(360))
                place.leftMargin = px(24)
                place.topMargin = px(120)
                parent.addView(it, place)
                it.loadBundle(null, "$nodes\n__bn.commit();".toByteArray(), 260f, 360f)
                it.hydrate()
            }
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    /** The lines that [view] draws. Without a layout it drew one line. */
    private fun lines(view: BakeText): List<String> {
        val layout = view.staticLayout ?: return listOf(withoutLineBreakMarks(view.textValue, 0, view.textValue.length))
        return (0 until layout.lineCount).map {
            withoutLineBreakMarks(layout.text, layout.getLineStart(it), layout.getLineEnd(it))
        }
    }

    @Test
    fun aBoxOfTheMinContentWidthHasTheLinesOfTheCore() {
        show()
        val wrong = main {
            val page = checkNotNull(root)
            val (corner, decor) = IntArray(2).also(page::getLocationInWindow) to activity.window.decorView
            assertTrue("SETUP: the root is not at the corner", corner[0] > 0 && corner[1] > 0)
            assertTrue("SETUP: the root is smaller", page.width < decor.width && page.height < decor.height)
            val found = texts(page).sortedWith(compareBy({ it.top }, { it.left }))
            assertEquals("SETUP: the texts", cases.size, found.size)
            cases.zip(found).mapNotNull { (case, view) ->
                val (lines, measured) = lines(view) to (view.height / (20 * density)).roundToInt()
                val byCore = view.inlineFragments.isNotEmpty()
                if (lines == case.lines.toList() && measured == lines.size && !byCore) null
                else "${case.wordBreak} ${case.text}: $lines in ${view.width} px, not ${case.lines.toList()}; " +
                    "$measured lines measured, by the core $byCore"
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
