package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * What a commit that moves views costs Android: no Java memory once it is warm, for a commit of JavaScript and for a
 * frame of an animation. A press is an event too, which has its own cost, so a press that commits is held against the
 * same press that does nothing. Needs the JNI libraries. Android's own counter sees the objects of the main thread
 * only: the memory of Rust and of JavaScript is not counted, and neither is what Android draws after the commit.
 */
class CommitAllocationDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private var sink: Any? = null

    /** The commits so far. A field: a function type with an Int would make an object of it on each call. */
    private var done = 0

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun pressable(view: View): View? =
        if (view.hasOnClickListeners()) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { pressable(g.getChildAt(it)) } }

    /** The first view under [view] that has the size which only the box of the page has. */
    private fun box(view: View, width: Int): View? =
        if (view is BakeView && view.width == width) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { box(g.getChildAt(it), width) } }

    /**
     * The bytes of [BLOCKS] blocks of [COMMITS] commits, each part after [WARM_UP] blocks that are not judged. With
     * [quietFirst] there are two parts on the same page, and in the first one nothing may move. [planted] makes one
     * `Integer` in each commit of the last part.
     */
    private fun run(
        name: String, page: String, start: String = "", quietFirst: Boolean = false, planted: Boolean = false,
        commit: (BakeNativeRootView, View) -> Unit,
    ): List<List<Int>> {
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        lateinit var root: BakeNativeRootView
        var boxWidth = 0
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            val dp = activity.resources.displayMetrics.density
            boxWidth = Math.round(BOX_WIDTH * dp)
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, (page + start).toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        val parts = List(if (quietFirst) 2 else 1) { IntArray(WARM_UP + BLOCKS) }
        val moved = IntArray(parts.size)
        done = 0
        main {
            val button = checkNotNull(pressable(root))
            val box = checkNotNull(box(root, boxWidth))
            @Suppress("DEPRECATION")
            fun block(part: Int): Int {
                val plant = planted && part == parts.lastIndex
                Debug.resetThreadAllocSize()
                repeat(COMMITS) {
                    val before = box.height
                    done++
                    if (plant) sink = PLANT + done
                    commit(root, button)
                    if (box.height != before) moved[part]++
                }
                return Debug.getThreadAllocSize()
            }
            @Suppress("DEPRECATION")
            Debug.startAllocCounting()
            try {
                for (part in parts.indices) for (b in parts[part].indices) parts[part][b] = block(part)
            } finally {
                @Suppress("DEPRECATION")
                Debug.stopAllocCounting()
            }
            root.destroy()
            activity.finish()
        }
        val all = COMMITS * (WARM_UP + BLOCKS)
        for (part in parts.indices) {
            Log.i("CommitAlloc", "$name, part ${part + 1}: ${parts[part].asList()} bytes per $COMMITS commits, the last $BLOCKS count; the box changed in ${moved[part]} of $all")
        }
        assertEquals("$name: how often the box changed", if (quietFirst) listOf(0, all) else listOf(all), moved.asList())
        return parts.map { it.drop(WARM_UP) }
    }

    /** What the commit adds to the press, for each block. */
    private fun commitsOfPresses(name: String, page: String = pageOf(DARK), planted: Boolean = false): List<Int> {
        val (quiet, commits) = run(name, page, quietFirst = true, planted = planted) { _, button -> button.performClick() }
        assertEquals("$name: each block of quiet presses costs the same", 1, quiet.toSet().size)
        return commits.map { it - quiet[0] }
    }

    private fun framesOfAnAnimation(name: String, page: String = pageOf(DARK), planted: Boolean = false): List<Int> {
        val start = SystemClock.uptimeMillis()
        return run(name, page, GROW, planted = planted) { root, _ -> frame(root, start, done) }.single()
    }

    @Test fun aCommitOfJavaScriptAllocatesNothing() =
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press"))

    @Test fun aFrameOfAnAnimationAllocatesNothing() =
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation"))

    @Test fun onAWhitePageTheyAllocateNothingToo() {
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, white", pageOf(WHITE)))
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation, white", pageOf(WHITE)))
    }

    /** The core sends the lines of a paragraph with a clamp. A commit beside it sends nothing for it. */
    @Test fun besideAParagraphWithAClampTheyAllocateNothingToo() {
        val page = pageOf(DARK, paragraph = true)
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, paragraph", page))
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation, paragraph", page))
    }

    /** A link in a paragraph of one font: the core sends its lines too, and nothing when only its place changes. */
    @Test fun aCommitThatMovesAParagraphWithALinkAllocatesNothing() = assertEquals(
        "bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, link moves", pageOf(DARK, link = "")),
    )

    /** PROBE, not for main. The numbers are for a comparison with the same test on the other side. */
    @Test fun probeWhatAChangedLinkCosts() {
        for ((name, link) in listOf(
            "same" to "",
            "new color" to """__bn.attr(word, "style", odd ? "color: #0000ff" : "color: #ff0000");""",
            "new text" to """__bn.text(word, odd ? "four" : "three");""",
        )) {
            val bytes = commitsOfPresses("PROBE link, $name", pageOf(DARK, link = link))
            Log.i("CommitAlloc", "PROBE link, $name: ${bytes.map { it.toFloat() / COMMITS }} bytes per commit")
        }
    }

    /** The control: both rows see one small object in each commit, and nothing else. */
    @Test fun oneNumberInEachCommitIsSeen() {
        val one = List(BLOCKS) { 16 * COMMITS }
        assertEquals("bytes that the commit adds to a press", one, commitsOfPresses("press, planted", planted = true))
        assertEquals("bytes of the frames", one, framesOfAnAnimation("animation, planted", planted = true))
    }

    /** What Android's callback for the next frame does, without the wait for it. */
    private fun frame(root: BakeNativeRootView, start: Long, n: Int) {
        root.motionFrameCallback.doFrame((start + 1000 + n * 100L) * 1_000_000)
        Choreographer.getInstance().removeFrameCallback(root.motionFrameCallback)
    }

    private companion object {
        const val COMMITS = 200
        const val WARM_UP = 10
        const val BLOCKS = 5
        const val BOX_WIDTH = 100

        /** Above 127: Java keeps the smaller numbers ready and makes no object for them. */
        const val PLANT = 1000

        /** The host reads the page's colour. White is -1, which Java keeps ready, so only another colour can cost. */
        const val DARK = "#101014"
        const val WHITE = "#ffffff"

        /**
         * A box in a parent that hides what does not fit, so the page keeps its size. The first presses do nothing, and each later one changes the box.
         * [link] adds a paragraph with a coloured word below the box, so it moves with it, and is what each later press does to the word.
         */
        fun pageOf(color: String, paragraph: Boolean = false, link: String? = null) = """
            var root = __bn.root(), page = __bn.create(0), clip = __bn.create(0), box = __bn.create(0), button = __bn.create(0), odd = false, presses = 0;
            __bn.attr(page, "style", "width: 280px; height: 160px; background-color: $color");
            __bn.attr(clip, "style", "height: 100px; overflow: hidden");
            __bn.attr(box, "style", "width: 100px; height: 20px; flex-shrink: 0; transition: height 400s linear");
            __bn.style(button, 4, 20, 0);
            __bn.handlers(button, 1);
            __bn.insert(clip, box, null);
            __bn.insert(page, clip, null);
            __bn.insert(page, button, clip);
            if ($paragraph) {
              var text = __bn.create(1);
              __bn.attr(text, "style", "width: 100px; font-size: 14px; line-height: 20px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2");
              ["one two ", "three"].forEach(function (value) { var part = __bn.create(1); __bn.text(part, value); __bn.insert(text, part, null); });
              __bn.insert(page, text, null);
            }
            if (${link != null}) {
              var line = __bn.create(1), word = __bn.create(1), lead = __bn.create(1);
              __bn.attr(line, "style", "width: 100px; font-size: 14px; line-height: 20px");
              __bn.attr(word, "style", "color: #ff0000");
              __bn.text(lead, "one two ");
              __bn.text(word, "three");
              __bn.insert(line, lead, null);
              __bn.insert(line, word, null);
              __bn.insert(clip, line, null);
            }
            __bn.insert(root, page, null);
            globalThis.__bnDispatch = function (key, type) {
              if (type !== "press" || ++presses <= ${COMMITS * (WARM_UP + BLOCKS)}) return 0;
              odd = !odd;
              __bn.attr(box, "style", odd
                ? "width: 100px; height: 60px; flex-shrink: 0; background-color: #ff0000; opacity: 0.5"
                : "width: 100px; height: 20px; flex-shrink: 0; background-color: #0000ff; opacity: 1");
              ${link.orEmpty()}
              __bn.commit();
              return 0;
            };
            __bn.commit();

        """.trimIndent()

        /** One dp in each frame of 100 ms. */
        val GROW = """
            setTimeout(function () {
              __bn.attr(box, "style", "width: 100px; height: 4020px; flex-shrink: 0; transition: height 400s linear");
              __bn.commit();
            }, 5);
        """.trimIndent()
    }
}
