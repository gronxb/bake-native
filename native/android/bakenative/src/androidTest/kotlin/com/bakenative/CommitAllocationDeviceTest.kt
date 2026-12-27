package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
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

    private fun coloredText(view: View): BakeText? =
        if (view is BakeText && view.textValue.startsWith("one two ")) view
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { coloredText(g.getChildAt(it)) } }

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
            root.loadBundle(null, (pageOf(page) + lists(page.rows) + (if (page.breaks) BREAKS else "") + start).toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        // Read there and judged here: an assertion on the main thread would end the whole run.
        var rows = emptyList<String>()
        var lifted = false
        var window: Int? = null
        main {
            if (page.lifted) {
                val row = root.transitionSource("row")
                val badge = root.transitionSource("badge")
                lifted = row != null && badge != null && badge.parent != null && badge.parent === row.parent
            }
            rows = lists(root).map { list -> "${list.metrics.rowExtentDp(0)} dp, ${(0 until 6).count { list.boundRowForSlotForTest(it) >= 0 } > 1}" }
            window = (activity.window.decorView.background as? ColorDrawable)?.color
        }
        assertEquals("SETUP, $name: the first row in each list, and whether rows show", page.rows.map { "${it.toFloat()} dp, true" }, rows)
        if (page.lifted) assertEquals("SETUP: the badge is lifted", true, lifted)
        if (app?.shows == true) {
            assertNotEquals("SETUP, $name: the window had another colour than the page", Color.parseColor(page.color), windowBefore)
            assertEquals("$name: the window keeps its colour while the bar shows", windowBefore, window)
        } else if (app != null) {
            assertEquals("SETUP, $name: the colour of the window", Color.parseColor(page.color), window)
        }
        val parts = List(if (quietFirst) 2 else 1) { IntArray(WARM_UP + BLOCKS) }
        val moved = IntArray(parts.size)
        var values = emptyList<Boolean>()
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
            // After the presses that do nothing, two show both values. They are not counted.
            val both = {
                val text = checkNotNull(text(root))
                List(2) { commit(root, button); text.unbroken }
            }
            @Suppress("DEPRECATION")
            Debug.startAllocCounting()
            try {
                for (part in parts.indices) for (b in parts[part].indices) parts[part][b] = block(part)
            } finally {
                @Suppress("DEPRECATION")
                Debug.stopAllocCounting()
            }
            if (page.breaks && quietFirst) values = both()
            root.destroy()
            activity.finish()
        }
        if (page.breaks && quietFirst) {
            assertEquals("SETUP, $name: each press breaks the lines or joins them", setOf(true, false), values.toSet())
        }
        val all = COMMITS * (WARM_UP + BLOCKS)
        for (part in parts.indices) {
            Log.i("CommitAlloc", "$name, part ${part + 1}: ${parts[part].asList()} bytes per $COMMITS commits, the last $BLOCKS count; the box changed in ${moved[part]} of $all")
        }
        assertEquals("$name: how often the box changed", if (quietFirst) listOf(0, all) else listOf(all), moved.asList())
        return parts.map { it.drop(WARM_UP) }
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

    @Test fun aCommitBesideALiftedChildAllocatesNothing() =
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 },
            commitsOfPresses("press, lifted child", Page(lifted = true)))

    @Test fun aFrameOfAnAnimationAllocatesNothing() =
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation"))

    @Test fun onAWhitePageTheyAllocateNothingToo() {
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, white", WHITE))
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation, white", WHITE))
    }

    /** The core sends the lines of a paragraph with a clamp. A commit beside it sends nothing for it. */
    @Test fun besideAParagraphWithAClampTheyAllocateNothingToo() {
        val page = Page(paragraph = true)
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, paragraph", page))
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation, paragraph", page))
    }

    /** A link in a paragraph of one font: the core sends its lines too, and nothing when only its place changes. */
    @Test fun aCommitThatMovesAParagraphWithALinkAllocatesNothing() = assertEquals(
        "bytes that the commit adds to a press", List(BLOCKS) { 0 }, commitsOfPresses("press, link moves", Page(link = "")),
    )

    /** The same paragraph, drawn in pieces, moves by a part of a device pixel: it gets its new insets and no new paint. */
    @Test fun aCommitThatMovesAParagraphByAPartOfAPixelAllocatesNothing() =
        movesByAPartOfAPixel("press, link moves by a part of a pixel", Page(link = "", tall = "60.3px"))

    /** The color changes between two letters that are kerned. The core measures that when the text comes, and never again. */
    @Test fun aCommitThatMovesAParagraphWithAColorBetweenKernedLettersAllocatesNothing() {
        val paint = Paint().apply { textSize = 100f }
        val kerning = paint.measureText("AV") - paint.measureText("A") - paint.measureText("V")
        assertTrue("SETUP: the font kerns A and V: $kerning", kerning < -1f)
        val words = "one two A" to "V three"
        assertEquals(
            "bytes that the commit adds to a press", List(BLOCKS) { 0 },
            commitsOfPresses("press, kerned letters move", Page(link = "", words = words)),
        )
        movesByAPartOfAPixel("press, kerned letters move by a part of a pixel", Page(link = "", tall = "60.3px", words = words))
    }

    private fun movesByAPartOfAPixel(name: String, page: Page) {
        lateinit var text: BakeText
        var inset = 0f
        var pieces = false
        val moved = IntArray(2)
        val begin = { root: BakeNativeRootView ->
            text = checkNotNull(coloredText(root))
            pieces = text.hasInlinePaint
            inset = text.insetTopPx
        }
        val (quiet, commits) = run(name, page, quietFirst = true, begin = begin) { _, button ->
            button.performClick()
            if (text.insetTopPx != inset) moved[if (done <= COMMITS * (WARM_UP + BLOCKS)) 0 else 1]++
            inset = text.insetTopPx
        }
        assertTrue("SETUP: drawn in pieces", pieces)
        assertEquals("SETUP: how often the insets changed", listOf(0, COMMITS * (WARM_UP + BLOCKS)), moved.asList())
        assertEquals("each block of quiet presses costs the same", 1, quiet.toSet().size)
        assertEquals("bytes that the commit adds to a press", List(BLOCKS) { 0 }, commits.map { it - quiet[0] })
    }

    private fun aPageAddsNothing(name: String, page: Page, inApp: App? = null) {
        assertEquals("bytes that the page adds to the presses", List(BLOCKS) { 0 }, morePerPress("press, $name", page, inApp))
        assertEquals("bytes of the frames", List(BLOCKS) { 0 }, framesOfAnAnimation("animation, $name", page))
        val one = List(BLOCKS) { 16 * COMMITS }
        // The control on this page. Its plain side stays without the number.
        app = null
        assertEquals("one number in each press", one, morePerPress("press, $name, planted", page, inApp, planted = true))
        assertEquals("one number in each frame", one, framesOfAnAnimation("animation, $name, planted", page, planted = true))
    }

    @Test fun aListAddsNothing() = aPageAddsNothing("one list", Page(rows = listOf(FIXED)))

    @Test fun twoListsAddNothing() = aPageAddsNothing("two lists", Page(rows = listOf(FIXED, FIXED)))

    /** The core tells a text in several lines so without sending the text again. */
    @Test fun aTextThatBreaksAndJoinsAddsNothing() = aPageAddsNothing("a text that breaks and joins", Page(breaks = true))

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

    /**
     * [rows]: a list for each, with the height of its rows. [paragraph]: one with a clamp, below the box.
     * [link]: a paragraph with a coloured word that moves with the box, and what each later press does to the word.
     * [tall]: the height of the box after each second press. [words]: that paragraph, its second part is the coloured one.
     * [breaks]: a text whose lines each commit breaks or joins.
     */
    private class Page(
        val color: String = "#101014",
        val rows: List<Int> = emptyList(),
        val paragraph: Boolean = false,
        val link: String? = null,
        val tall: String = "60px",
        val words: Pair<String, String> = "one two " to "three",
        val breaks: Boolean = false,
        val lifted: Boolean = false,
    )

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
        fun pageOf(page: Page) = """
            var root = __bn.root(), page = __bn.create(0), clip = __bn.create(0), box = __bn.create(0), button = __bn.create(0), odd = false, presses = 0;
            __bn.attr(page, "style", "width: 280px; height: 160px; background-color: ${page.color}");
            __bn.attr(clip, "style", "height: 100px; overflow: hidden");
            __bn.attr(box, "style", "width: 100px; height: 20px; flex-shrink: 0; transition: height 400s linear");
            __bn.style(button, 4, 20, 0);
            __bn.handlers(button, 1);
            __bn.insert(clip, box, null);
            __bn.insert(page, clip, null);
            __bn.insert(page, button, clip);
            if (${page.lifted}) {
              var row = __bn.create(0), badge = __bn.create(0);
              __bn.attr(row, "id", "row");
              __bn.attr(row, "style", "height: 16px");
              __bn.handlers(row, ${HANDLER_POINTER or HANDLER_PRESS});
              __bn.attr(badge, "id", "badge");
              __bn.attr(badge, "style", "position: relative; width: 18px; height: 16px");
              __bn.insert(row, badge, null);
              __bn.insert(page, row, null);
            }
            if (${page.paragraph}) {
              var text = __bn.create(1);
              __bn.attr(text, "style", "width: 100px; font-size: 14px; line-height: 20px; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2");
              ["one two ", "three"].forEach(function (value) { var part = __bn.create(1); __bn.text(part, value); __bn.insert(text, part, null); });
              __bn.insert(page, text, null);
            }
            if (${page.link != null}) {
              var line = __bn.create(1), word = __bn.create(1), lead = __bn.create(1);
              __bn.attr(line, "style", "width: 100px; font-size: 14px; line-height: 20px");
              __bn.attr(word, "style", "color: #ff0000");
              __bn.text(lead, "${page.words.first}");
              __bn.text(word, "${page.words.second}");
              __bn.insert(line, lead, null);
              __bn.insert(line, word, null);
              __bn.insert(clip, line, null);
            }
            __bn.insert(root, page, null);
            globalThis.__bnDispatch = function (key, type) {
              if (type !== "press" || ++presses <= ${COMMITS * (WARM_UP + BLOCKS)}) return 0;
              odd = !odd;
              __bn.attr(box, "style", odd
                ? "width: 100px; height: ${page.tall}; flex-shrink: 0; background-color: #ff0000; opacity: 0.5"
                : "width: 100px; height: 20px; flex-shrink: 0; background-color: #0000ff; opacity: 1");
              ${page.link.orEmpty()}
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
        val BREAKS = """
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
