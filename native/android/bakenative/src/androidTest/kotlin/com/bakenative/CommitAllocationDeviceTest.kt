package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.fragment.app.FragmentActivity
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.elsewhere.ToolbarBars
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/** The kind of activity that an app of `create-bake-app` has. */
class FragmentTestActivity : FragmentActivity()

/** Has the method of AppCompat that the host looks for by name. */
class NamedBarTestActivity : FragmentActivity() {
    fun getSupportActionBar(): Any? = bar

    companion object {
        var bar: Any? = null
    }
}

/** As the bar of an AppCompat theme: its class is public. The bar of a toolbar is not, see [ToolbarBars]. */
class HiddenThemeBar {
    fun isShowing() = false
}

/**
 * What a commit that moves views costs Android: no Java memory once it is warm, for a commit of JavaScript and for a
 * frame of an animation. A press is an event too, which has its own cost, so a press that commits is held against the
 * same press that does nothing. A page with a list pays in both, so its presses are held against those of the page
 * without one, and so are those of an app that colours the bars of its window like the page. Needs the JNI libraries.
 * Android's own counter sees the objects of the main thread only: the memory of Rust and of JavaScript is not counted,
 * and neither is what Android draws after the commit.
 */
class CommitAllocationDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private var sink: Any? = null

    /** The commits so far. A field: a function type with an Int would make an object of it on each call. */
    private var done = 0

    /**
     * An app whose root colours the window: its kind of activity, and the bar that AppCompat gives it.
     * While that one [shows], the window keeps its colour.
     */
    private class App(val activity: Class<out Activity>, val bar: Any? = null, val shows: Boolean = false)

    /** Without one: a plain activity, which keeps its colour. */
    private var app: App? = null

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun pressable(view: View): View? =
        if (view.hasOnClickListeners()) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { pressable(g.getChildAt(it)) } }

    /** The first view under [view] that has the size which only the box of the page has. */
    private fun box(view: View, width: Int): View? =
        if (view is BakeView && view.width == width) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { box(g.getChildAt(it), width) } }

    private fun text(view: View): BakeText? =
        view as? BakeText ?: (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { text(g.getChildAt(it)) } }

    private fun lists(view: View): List<BakeRecyclerList> =
        if (view is BakeRecyclerList) listOf(view)
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { lists(g.getChildAt(it)) } }.orEmpty()

    /**
     * The bytes of [BLOCKS] blocks of [COMMITS] commits, each part after [WARM_UP] blocks that are not judged. With
     * [quietFirst] there are two parts on the same page, and in the first one nothing may move. [planted] makes one
     * `Integer` in each commit of the last part. [begin] runs right before the first block and counts for nothing.
     */
    private fun run(
        name: String, page: Page, start: String = "", quietFirst: Boolean = false, planted: Boolean = false,
        begin: (BakeNativeRootView) -> Unit = {}, commit: (BakeNativeRootView, View) -> Unit,
    ): List<List<Int>> {
        val app = app
        NamedBarTestActivity.bar = app?.bar
        val activity: Activity = instrumentation.startActivitySync(
            Intent(
                instrumentation.targetContext,
                app?.activity ?: ImeTestPlainActivity::class.java,
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        lateinit var root: BakeNativeRootView
        var boxWidth = 0
        var windowBefore: Int? = null
        main {
            windowBefore = (activity.window.decorView.background as? ColorDrawable)?.color
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            root.syncsHostWindowChrome = app != null
            val dp = activity.resources.displayMetrics.density
            boxWidth = Math.round(BOX_WIDTH * dp)
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            root.loadBundle(null, (page(page.color) + lists(page.rows) + (if (page.words) WORDS else "") + start).toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        // Read there and judged here: an assertion on the main thread would end the whole run.
        var rows = emptyList<String>()
        var window: Int? = null
        main {
            rows = lists(root).map { list -> "${list.metrics.rowExtentDp(0)} dp, ${(0 until 6).count { list.boundRowForSlotForTest(it) >= 0 } > 1}" }
            window = (activity.window.decorView.background as? ColorDrawable)?.color
        }
        assertEquals("SETUP, $name: the first row in each list, and whether rows show", page.rows.map { "${it.toFloat()} dp, true" }, rows)
        if (app?.shows == true) {
            assertNotEquals("SETUP, $name: the window had another colour than the page", Color.parseColor(page.color), windowBefore)
            assertEquals("$name: the window keeps its colour while the bar shows", windowBefore, window)
        } else if (app != null) {
            assertEquals("SETUP, $name: the colour of the window", Color.parseColor(page.color), window)
        }
        val parts = List(if (quietFirst) 2 else 1) { IntArray(WARM_UP + BLOCKS) }
        val moved = IntArray(parts.size)
        var values = emptyList<Int>()
        var costs = emptyList<String>()
        var called = emptyList<String>()
        done = 0
        main {
            val button = checkNotNull(pressable(root))
            val box = checkNotNull(box(root, boxWidth))
            begin(root)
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
            // After the presses that do nothing, two show both heights of the text. They are not counted.
            val both = {
                val text = checkNotNull(text(root))
                List(2) { commit(root, button); text.height }
            }
            @Suppress("DEPRECATION")
            Debug.startAllocCounting()
            try {
                for (part in parts.indices) for (b in parts[part].indices) parts[part][b] = block(part)
            } finally {
                @Suppress("DEPRECATION")
                Debug.stopAllocCounting()
            }
            if (page.words && quietFirst) {
                values = both()
                called = methodsOf(activity) { repeat(2) { commit(root, button) } }
                costs = costsByThemselves(root, checkNotNull(text(root)))
            }
            root.destroy()
            activity.finish()
        }
        for (cost in costs) Log.i("CommitAlloc", "$name, by itself: $cost")
        for (method in called) Log.i("CommitAlloc", "$name, called in two commits: $method")
        if (page.words && quietFirst) {
            assertEquals("SETUP, $name: each press breaks the text into two lines or joins them, heights $values", 2, Math.round(values.max() / values.min().toFloat()))
        }
        val all = COMMITS * (WARM_UP + BLOCKS)
        for (part in parts.indices) {
            Log.i("CommitAlloc", "$name, part ${part + 1}: ${parts[part].asList()} bytes per $COMMITS commits, the last $BLOCKS count; the box changed in ${moved[part]} of $all")
        }
        assertEquals("$name: how often the box changed", if (quietFirst) listOf(0, all) else listOf(all), moved.asList())
        return parts.map { it.drop(WARM_UP) }
    }

    /** Every Java method that ran while [work] did, as ART's own trace names it. An `<init>` is an object that was made. */
    private fun methodsOf(activity: Activity, work: () -> Unit): List<String> {
        val file = File(activity.cacheDir, "commit.trace")
        Debug.startMethodTracing(file.path, 32 shl 20)
        try {
            work()
        } finally {
            Debug.stopMethodTracing()
        }
        val text = String(file.readBytes(), Charsets.ISO_8859_1)
        file.delete()
        return text.substringAfter("*methods\n", "no list of methods\n").substringBefore("*end").trim().lines()
            .map { it.substringAfter('\t').replace('\t', ' ') }.sorted()
    }

    /** The bytes of [COMMITS] calls that the core can make for a text, each made here and not by a commit. */
    @Suppress("DEPRECATION")
    private fun costsByThemselves(root: BakeNativeRootView, text: BakeText): List<String> {
        val host = root.host
        val holder = text.parent as View
        fun cost(what: String, call: () -> Unit): String {
            repeat(COMMITS) { done++; call() }
            Debug.resetThreadAllocSize()
            repeat(COMMITS) { done++; call() }
            return "$what ${Debug.getThreadAllocSize()} bytes for $COMMITS calls"
        }
        Debug.startAllocCounting()
        try {
            return listOf(
                cost("nothing") {},
                cost("fontMetrics") { host.fontMetrics(10f, 400) },
                cost("measureText, one line") { host.measureText("abcd efgh", 10f, 400, 0, -1f) },
                cost("measureText, two lines") { host.measureText("abcd efgh", 10f, 400, 0, 30f) },
                cost("setFrame of the text") { host.setFrame(text, 0f, 0f, if (done % 2 == 0) 90f else 40f, 14f) },
                cost("setFrame of its box") { host.setFrame(holder, 0f, 120f, if (done % 2 == 0) 90f else 40f, 28f) },
                cost("invalidate of the text") { text.invalidate() },
            )
        } finally {
            Debug.stopAllocCounting()
        }
    }

    /** The blocks of quiet presses, and those of presses that commit. */
    private fun presses(name: String, page: Page, planted: Boolean = false): List<List<Int>> {
        val blocks = run(name, page, quietFirst = true, planted = planted) { _, button -> button.performClick() }
        assertEquals("$name: each block of quiet presses costs the same", 1, blocks[0].toSet().size)
        return blocks
    }

    /** What the commit adds to the press, for each block. */
    private fun commitsOfPresses(name: String, page: Page = DARK, planted: Boolean = false): List<Int> {
        val (quiet, commits) = presses(name, page, planted)
        return commits.map { it - quiet[0] }
    }

    /** What a page adds to each press that commits, against the plain page in a plain activity. */
    private fun morePerPress(name: String, page: Page, inApp: App? = null, planted: Boolean = false): List<Int> {
        val plain = presses("$name, the plain page", DARK)[1]
        assertEquals("$name: each block on the plain page costs the same", 1, plain.toSet().size)
        app = inApp
        return presses(name, page, planted)[1].map { it - plain[0] }
    }

    private fun framesOfAnAnimation(name: String, page: Page = DARK, planted: Boolean = false): List<Int> {
        var start = 0L
        // The clock of a transition starts at its first frame, which moves nothing. So one frame runs before those that count,
        // and their times begin after the setup, however long that took.
        val begin = { root: BakeNativeRootView ->
            start = SystemClock.uptimeMillis()
            frame(root, start, 0)
        }
        return run(name, page, GROW, planted = planted, begin = begin) { root, _ -> frame(root, start, done) }.single()
    }

    @Test fun aCommitOfJavaScriptAllocatesNothing() =
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press"))

    @Test fun aFrameOfAnAnimationAllocatesNothing() =
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation"))

    @Test fun onAWhitePageTheyAllocateNothingToo() {
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, white", WHITE))
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation, white", WHITE))
    }

    private fun aPageAddsNothing(name: String, page: Page, inApp: App? = null) {
        val none = List(BLOCKS) { 0 }
        val one = List(BLOCKS) { 16 * COMMITS }
        val seen = LinkedHashMap<String, Result<List<Int>>>()
        // Every step runs and is logged before the first one is judged.
        fun step(what: String, bytes: () -> List<Int>) {
            seen[what] = runCatching(bytes).also { Log.i("CommitAlloc", "$name, step \"$what\": $it") }
        }
        step("bytes that the page adds to the presses") { morePerPress("press, $name", page, inApp) }
        step("bytes of the frames") { framesOfAnAnimation("animation, $name", page) }
        // The control on this page. Its plain side stays without the number.
        app = null
        step("one number in each press") { morePerPress("press, $name, planted", page, inApp, planted = true) }
        step("one number in each frame") { framesOfAnAnimation("animation, $name, planted", page, planted = true) }
        val wanted = seen.keys.zip(listOf(none, none, one, one)).toMap()
        assertEquals("$name, all steps", wanted, seen.mapValues { (_, bytes) -> bytes.getOrElse { it.toString() } })
    }

    @Test fun aListAddsNothing() = aPageAddsNothing("one list", Page(rows = listOf(FIXED)))

    @Test fun twoListsAddNothing() = aPageAddsNothing("two lists", Page(rows = listOf(FIXED, FIXED)))

    /** The box of the text changes, not the text itself. */
    @Test fun aTextThatBreaksAndJoinsAddsNothing() = aPageAddsNothing("a text that breaks and joins", Page(words = true))

    /** Limit: rows below 128. From there on the list still makes a key of 16 B for each row on the screen (#1070). */
    @Test fun aListThatMeasuresItsRowsAddsNothing() = aPageAddsNothing("a list that measures its rows", Page(rows = listOf(MEASURED)))

    @Test fun anAppThatColoursItsWindowAddsNothing() =
        aPageAddsNothing("the app of the template", DARK, App(FragmentTestActivity::class.java))

    @Test fun anAppCompatAppThatColoursItsWindowAddsNothing() =
        aPageAddsNothing("a hidden bar", DARK, App(NamedBarTestActivity::class.java, HiddenThemeBar()))

    @Test fun anAppWithAHiddenToolbarBarAddsNothing() =
        aPageAddsNothing("a hidden toolbar bar", DARK, App(NamedBarTestActivity::class.java, ToolbarBars.of(false)))

    @Test fun anAppWithAToolbarBarKeepsItsWindowAndAddsNothing() =
        aPageAddsNothing("a toolbar bar that shows", DARK, App(NamedBarTestActivity::class.java, ToolbarBars.of(true), shows = true))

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

    /** [rows]: a list for each, with the height of its rows. [words]: a text whose lines each commit breaks or joins. */
    private class Page(val color: String = "#101014", val rows: List<Int> = emptyList(), val words: Boolean = false)

    private companion object {
        const val COMMITS = 200
        const val WARM_UP = 10
        const val BLOCKS = 5
        const val BOX_WIDTH = 100

        /** Above 127: Java keeps the smaller numbers ready and makes no object for them. */
        const val PLANT = 1000

        /** The host reads the page's colour. White is -1, which Java keeps ready, so only another colour can cost. */
        val DARK = Page()
        val WHITE = Page("#ffffff")

        /** The height of a row: as the list says, or measured, where the list says 10 too. */
        const val FIXED = 10
        const val MEASURED = 8

        /**
         * A box in a parent that hides what does not fit, so the page keeps its size. The first presses do nothing, and each later one changes the box.
         */
        fun page(color: String) = """
            var root = __bn.root(), page = __bn.create(0), clip = __bn.create(0), box = __bn.create(0), button = __bn.create(0), odd = false, presses = 0;
            __bn.attr(page, "style", "width: 280px; height: 160px; background-color: $color");
            __bn.attr(clip, "style", "height: 100px; overflow: hidden");
            __bn.attr(box, "style", "width: 100px; height: 20px; flex-shrink: 0; transition: height 400s linear");
            __bn.style(button, 4, 20, 0);
            __bn.handlers(button, 1);
            __bn.insert(clip, box, null);
            __bn.insert(page, clip, null);
            __bn.insert(page, button, clip);
            __bn.insert(root, page, null);
            globalThis.__bnDispatch = function (key, type) {
              if (type !== "press" || ++presses <= ${COMMITS * (WARM_UP + BLOCKS)}) return 0;
              odd = !odd;
              __bn.attr(box, "style", odd
                ? "width: 100px; height: 60px; flex-shrink: 0; background-color: #ff0000; opacity: 0.5"
                : "width: 100px; height: 20px; flex-shrink: 0; background-color: #0000ff; opacity: 1");
              __bn.commit();
              return 0;
            };
            __bn.commit();

        """.trimIndent()

        /** 15 dp for each list, below the button. A list as the renderers make it: size, 20 rows, their height, flags, handlers. */
        fun lists(rows: List<Int>) = rows.joinToString("") { height ->
            """
            (function () {
              var list = __bn.create(4);
              __bn.style(list, 3, 100, 0);
              __bn.style(list, 4, 15, 0);
              __bn.style(list, 110, 20, 0);
              __bn.style(list, 111, $FIXED, 0);
              __bn.style(list, 113, ${if (height == FIXED) 0 else 1}, 0);
              __bn.handlers(list, 2);
              for (var i = 0; i < 6; i++) {
                var row = __bn.create(0);
                __bn.style(row, 3, 90, 0);
                __bn.style(row, 4, $height, 0);
                __bn.insert(list, row, null);
              }
              __bn.insert(page, list, null);
              __bn.commit();
            })();

            """.trimIndent()
        }

        /** 54 dp or less of text with spacing, in a box of 90 dp and then of 40 dp. It changes with each press that commits. */
        val WORDS = """
            var holder = __bn.create(0), line = __bn.create(1), press = globalThis.__bnDispatch;
            __bn.attr(holder, "style", "width: 90px; height: 28px");
            __bn.attr(line, "style", "font-size: 10px; line-height: 14px; letter-spacing: 1px");
            __bn.text(line, "abcd efgh");
            __bn.insert(holder, line, null);
            __bn.insert(page, holder, null);
            globalThis.__bnDispatch = function (key, type) {
              if (type === "press" && presses >= ${COMMITS * (WARM_UP + BLOCKS)})
                __bn.attr(holder, "style", odd ? "width: 90px; height: 28px" : "width: 40px; height: 28px");
              return press(key, type);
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
