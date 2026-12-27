package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import kotlin.math.abs
import kotlin.math.roundToInt
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A word that is wider than its box of fixed width and height sticks out whole, also when a new text brings it, and the
 * scroll view around it reaches its last line. In a root that is smaller than the window and not at its corner. The lines
 * are those of `fixed_box_wide_words.rs`, and `FixedBoxWordTests` has the same texts on iOS. Needs the JNI libraries.
 */
class FixedBoxWordDeviceTest {
    /** A text in the box of 40 x 20 dp: its lines of 20 dp, and whether a word of it is wider than the box. */
    private class Step(val text: String, val lines: Int, val sticksOut: Boolean)

    private val steps = listOf(
        Step("a b", 1, false),
        Step("a extraordinary b", 3, true),
        Step("a b", 1, false),
        Step("$64,231.50", 1, true),
        Step("$64,232.75", 1, true),
        Step("$1", 1, false),
        Step("a incomprehensible b", 3, true),
    )

    /** What a page shows. The [ink] is in pixels of the window, the [end] is the largest offset of the scroll view. */
    private data class Seen(
        val pieces: List<BakeInlineTextFragment>, val ink: Rect, val place: Rect, val offset: Int, val end: Int,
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

    private fun settle() {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    @After
    fun finish() = main {
        root?.destroy()
        activity.finish()
    }

    private fun <T : View> find(view: View, matches: (View) -> T?): T? =
        matches(view) ?: (view as? ViewGroup)?.let { group ->
            (0 until group.childCount).firstNotNullOfOrNull { find(group.getChildAt(it), matches) }
        }

    /** A page with the first of [texts], [size] dp large, in a box of [width] dp. Each press writes the next one. */
    private fun show(texts: List<String>, width: Double = 40.0, size: Double = 16.0): BakeNativeRootView {
        val page = """
            var texts = [${texts.joinToString(",") { "\"$it\"" }}], at = 0;
            function node(parent, kind, style) {
              var made = __bn.create(kind);
              __bn.attr(made, "style", style);
              __bn.insert(parent, made, null);
              return made;
            }
            var button = node(__bn.root(), 0, "position: absolute; right: 0; top: 0; width: 20px; height: 20px");
            __bn.handlers(button, 1);
            var place = "position: absolute; left: 30px; top: 20px; width: 200px; height: 40px; ";
            var scroll = node(__bn.root(), 3, place + "overflow: scroll");
            var box = "flex-shrink: 0; width: ${width}px; height: 20px; ";
            var text = node(scroll, 1, box + "font-size: ${size}px; line-height: 20px; color: #ff0000");
            __bn.text(text, texts[0]);
            __bnDispatch = function (key, type) {
              if (type === "press") { __bn.text(text, texts[++at]); __bn.commit(); }
              return 0;
            };
            __bn.commit();
        """.trimIndent()
        val made = main {
            root?.destroy()
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            BakeNativeRootView(activity).also {
                root = it
                val place = FrameLayout.LayoutParams(px(260), px(200))
                place.leftMargin = px(24)
                place.topMargin = px(120)
                parent.addView(it, place)
                it.loadBundle(null, page.toByteArray(), 260f, 200f)
                it.hydrate()
            }
        }
        settle()
        return made
    }

    /** Writes the next text of [root], as its button does. */
    private fun writeNext(root: BakeNativeRootView) {
        main {
            val button = find(root) { view -> view.takeIf { it.hasOnClickListeners() } }
            assertTrue("SETUP: the button", checkNotNull(button).performClick())
        }
        settle()
    }

    /** The place of the red letters in the window. */
    private fun ink(): Rect {
        val decor = activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        decor.draw(Canvas(bitmap))
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        bitmap.recycle()
        val ink = Rect()
        for ((at, color) in pixels.withIndex()) {
            if (Color.alpha(color) < 150 || Color.red(color) < 150) continue
            if (Color.green(color) > 110 || Color.blue(color) > 110) continue
            val (x, y) = at % decor.width to at / decor.width
            ink.union(Rect(x, y, x + 1, y + 1))
        }
        return ink
    }

    /** What [root] shows now. Leaves the scroll view at its end. */
    private fun seen(root: BakeNativeRootView): Seen = main {
        val text = checkNotNull(find(root) { it as? BakeText }) { "SETUP: no text" }
        val inner = find(root) { view -> (view as? BakeScroll)?.takeIf { it !== root.pageScrollView } }
        val scroll = checkNotNull(inner) { "SETUP: no scroll view" }
        val corner = IntArray(2).also(text::getLocationInWindow)
        val place = Rect(corner[0], corner[1], corner[0] + text.width, corner[1] + text.height)
        val (pieces, ink, offset) = Triple(text.inlineFragments.map { it.copy() }, ink(), scroll.scrollY)
        scroll.scrollToDp(0f, 10_000f, animated = false)
        Seen(pieces, ink, place, offset, scroll.scrollY)
    }

    /** What is wrong with [seen]. [corner] is the one of the text box in the window. */
    private fun wrong(step: Step, seen: Seen, corner: Pair<Int, Int>): List<String> = buildList {
        fun check(right: Boolean, what: () -> String) { if (!right) add(what()) }
        val box = Rect(corner.first, corner.second, corner.first + px(40), corner.second + px(20))
        val edges = listOf<(Rect) -> Int>({ it.left }, { it.top }, { it.right }, { it.bottom })
        check(edges.all { edge -> abs(edge(seen.place) - edge(box)) <= 1 }) { "the box is at ${seen.place}, not $box" }
        val lines = seen.pieces.map { it.line }.distinct().size
        val placed = if (step.sticksOut) step.lines else 0
        check(lines == placed) { "the core placed $lines lines, not $placed" }
        val ink = seen.ink
        check(ink.left in box.left - 1..box.left + px(6)) { "the ink starts at ${ink.left} px, the box at ${box.left}" }
        if (step.sticksOut) check(ink.right > box.right + px(20)) { "the ink ends at ${ink.right} px, the box at ${box.right}" }
        else check(ink.right <= box.right) { "the ink ends at ${ink.right} px, the box at ${box.right}" }
        // The scroll view shows two lines.
        val shown = minOf(step.lines, 2)
        check(ink.bottom > box.top + px(20 * shown - 20) && ink.bottom <= box.top + px(20 * shown) + 1) {
            "the ink ends at ${ink.bottom} px, $shown lines at ${box.top + px(20 * shown)}"
        }
        val end = maxOf(0, px(20 * step.lines - 40))
        check(abs(seen.end - end) <= 1) { "the scroll view ends at ${seen.end} px, not $end" }
        check(seen.offset == 0) { "the scroll view is at ${seen.offset} px" }
    }

    @Test
    fun aNewWordThatIsTooWideSticksOutInARootThatIsNotTheWindow() {
        val root = show(steps.map { it.text })
        val corner = main {
            val at = IntArray(2).also(root::getLocationInWindow)
            val decor = activity.window.decorView
            assertTrue("SETUP: the root is not at the corner", at[0] > 0 && at[1] > 0)
            assertTrue("SETUP: the root is smaller", root.width < decor.width && root.height < decor.height)
            at[0] + px(30) to at[1] + px(20)
        }
        val written = steps.mapIndexed { n, _ ->
            if (n > 0) writeNext(root)
            seen(root)
        }
        val fresh = steps.map { it.text }.distinct().associateWith { seen(show(listOf(it))) }
        val wrong = steps.zip(written).flatMapIndexed { n, (step, seen) ->
            val new = checkNotNull(fresh[step.text])
            val other = if (seen == new) emptyList() else listOf("$seen, in a new page $new")
            (wrong(step, seen, corner) + other).map { "$n, ${step.text}: $it" }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    /**
     * A price in a box that is as wide as it is, and one step of 1/64 pixel more and less. After "1" the core adds up the
     * characters, which Android measures one by one at another size than the whole price. It must not get another answer
     * than a new page does. The second font size is nearly 1/64 pixel more than Android takes at the real size.
     */
    @Test
    fun aPriceAsWideAsItsBoxLooksAsInANewPage() {
        val measurer = BakeTextMeasurer(density, activity)
        val prices = listOf("$64,231.50", "$11,111.17", "+17.71%", "$1,234,567.89")
        val wrong = listOf(16.0, 16.0 + 15.0 / (1024.0 * density)).flatMap { size ->
            prices.flatMap { price ->
                val measured = main { measurer.measure(price, size.toFloat(), 400, 1, Float.POSITIVE_INFINITY) }
                val whole = Float.fromBits((measured ushr 32).toInt()).toDouble()
                // A line that is one step too wide stays with Android, as in Chromium.
                listOf(-3 to true, -1 to false, 0 to false, 1 to false).mapNotNull { (steps, byCore) ->
                    val width = whole + steps / (64.0 * density)
                    val page = show(listOf("1", price), width, size)
                    writeNext(page)
                    val written = seen(page)
                    val new = seen(show(listOf(price), width, size))
                    val placed = new.pieces.isNotEmpty()
                    if (written == new && placed == byCore) null
                    else "$price at $size dp, $steps steps, placed by the core $placed: $written, in a new page $new"
                }
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }
}
