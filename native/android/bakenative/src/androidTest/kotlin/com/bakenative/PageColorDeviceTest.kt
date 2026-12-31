package com.bakenative

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** The window of an app whose root colours it, and which box of a page gives the colour (#1099). Needs the JNI libraries. */
class PageColorDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val density = activity.resources.displayMetrics.density

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun settle() {
        SystemClock.sleep(200)
        instrumentation.waitForIdleSync()
    }

    @After
    fun finish() = main { activity.finish() }

    /** A root of this size and place in dp, with a page that commits once. */
    private fun show(page: String, width: Int, height: Int, left: Int, top: Int, coloursWindow: Boolean): BakeNativeRootView {
        lateinit var root: BakeNativeRootView
        main {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            root.syncsHostWindowChrome = coloursWindow
            val size = FrameLayout.LayoutParams((width * density).toInt(), (height * density).toInt())
            size.leftMargin = (left * density).toInt()
            size.topMargin = (top * density).toInt()
            parent.addView(root, size)
            root.loadBundle(null, (BOX + page + "\n__bn.commit();").toByteArray(), width.toFloat(), height.toFloat())
            root.hydrate()
        }
        settle()
        return root
    }

    /** The colours of the window and, where Android still has them, of its two bars. */
    private fun colours(): List<String> {
        var found = emptyList<Int?>()
        main {
            val window = activity.window
            found = listOf((window.decorView.background as? ColorDrawable)?.color)
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT < 35) found = found + window.statusBarColor + window.navigationBarColor
        }
        return found.map { it?.let(Integer::toHexString) ?: "none" }
    }

    private fun aPageColoursTheWindow(expected: String, page: String, width: Int = 280, height: Int = 160, left: Int = 24, top: Int = 120) {
        val before = colours()
        val want = Integer.toHexString(Color.parseColor(expected))
        assertNotEquals("SETUP: the window has another colour before", want, before[0])
        val root = show(page, width, height, left, top, coloursWindow = true)
        val after = colours()
        main(root::destroy)
        assertEquals("the window and its bars after one commit", before.map { want }, after)
    }

    /** A guard: this one was right before #1099 too, because a root that fills the window commits again when it gets its size. */
    @Test fun aDarkPageColoursTheWindowAfterItsFirstCommit() {
        val (width, height) = activity.resources.configuration.run { screenWidthDp to screenHeightDp }
        aPageColoursTheWindow(DARK, box("root", "width: ${width}px; height: ${height}px; $ON_DARK"), width, height, left = 0, top = 0)
    }

    @Test fun soDoesOneInARootThatIsSmallerThanTheWindow() = aPageColoursTheWindow(DARK, box("root", "$FULL; $ON_DARK"))

    @Test fun soDoesOneInAScrollView() =
        aPageColoursTheWindow(DARK, box("root", FULL, tag = SCROLL_VIEW, inside = box("it", "$FULL; $ON_DARK")))

    @Test fun aPageWithoutABackgroundLeavesTheWindowWhite() = aPageColoursTheWindow("#ffffff", box("root", FULL))

    /**
     * Unlike before #1099: a box must be as high as 75 % of the page. The bars that Android draws over the root are not part
     * of the page. The box here is high enough for the page and too low for the whole root.
     */
    @Test fun theBarsOverTheRootAreNotPartOfThePage() {
        lateinit var root: BakeNativeRootView
        main {
            @Suppress("DEPRECATION")
            activity.window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            root = BakeNativeRootView(activity)
            activity.setContentView(root)
        }
        settle()
        var whole = 0f
        var page = 0f
        var found = 0
        main {
            whole = root.height / density
            page = root.viewportHDp
            val height = (whole + page) / 2 * 0.75f
            val script = BOX + box("root", "width: 100%; height: ${height}px; flex-shrink: 0; $ON_DARK") + "\n__bn.commit();"
            root.loadBundle(null, script.toByteArray(), root.viewportWDp, page)
            root.hydrate()
        }
        settle()
        main {
            found = root.lastSyncedPageBg
            root.destroy()
        }
        assertTrue("SETUP: bars of 8 dp or more over the root, the page has $page of $whole dp", page > 0 && whole - page >= 8)
        assertEquals("the page has $page of $whole dp", DARK, "#" + Integer.toHexString(found).takeLast(6))
    }

    /**
     * The icons stand on the page itself, so they have to fit the box that is painted there and not the one behind it: a box
     * before `body`, and an inner box before the outer one.
     */
    @Test fun theIconsOfTheBarsFitTheBoxBehindThem() {
        assumeTrue("Android draws the page behind its bars from Android 15 on", Build.VERSION.SDK_INT >= 35)
        fun page(colour: String, inside: String = "") = box("root", "$WHOLE; $colour", inside = inside)
        for ((name, body, page, icons) in listOf(
            IconCase("dark on a white body", WHITE, page(ON_DARK), BakeBarIcons.WHITE),
            IconCase("white on a dark body", DARK, page(ON_WHITE), BakeBarIcons.DARK),
            IconCase("dark in a white box", WHITE, page(ON_WHITE, box("it", "$WHOLE; $ON_DARK")), BakeBarIcons.WHITE),
            IconCase("white in a dark box", DARK, page(ON_DARK, box("it", "$WHOLE; $ON_WHITE")), BakeBarIcons.DARK),
        )) {
            lateinit var root: BakeNativeRootView
            main {
                BakeBarIcons.set(activity.window, if (icons == BakeBarIcons.WHITE) BakeBarIcons.DARK else BakeBarIcons.WHITE)
                root = BakeNativeRootView(activity)
                root.syncsHostWindowChrome = true
                root.ignoresSafeArea = true
                activity.setContentView(root)
            }
            settle()
            // In px of the page the root got: a percentage of the height counts nothing here, because the root box has no fixed one.
            main {
                root.loadStylesheet("body { background-color: $body }")
                val sizes = "var W = ${root.viewportWDp}, H = ${root.viewportHDp};\n"
                root.loadBundle(null, (sizes + BOX + page + "\n__bn.commit();").toByteArray(), root.viewportWDp, root.viewportHDp)
                root.hydrate()
            }
            settle()
            var found = -1
            var colour = 0
            var high = 0
            var wanted = 0
            main {
                found = BakeBarIcons.of(activity.window)
                colour = root.lastSyncedPageBg
                high = heightOfBox(root, Color.parseColor(if (icons == BakeBarIcons.WHITE) DARK else WHITE))
                wanted = (root.viewportHDp * density).toInt()
                root.destroy()
            }
            val what = "$name: page colour #${Integer.toHexString(colour)}, box $high px high, page $wanted px"
            assertTrue("SETUP: the box fills the page. $what", wanted > 0 && kotlin.math.abs(high - wanted) <= 1)
            assertEquals(what, icons, found)
        }
    }

    /** The height in px of the box that has this colour, or 0. Nothing else in a case has it: `body` has the other one. */
    private fun heightOfBox(view: View, colour: Int): Int =
        if (view is BakeView && view.backgroundArgb == colour) view.height
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).maxOfOrNull { heightOfBox(g.getChildAt(it), colour) } } ?: 0

    private data class IconCase(val name: String, val body: String, val page: String, val icons: Int)

    /** Which box gives the colour. The sizes stay 1 dp off a limit. Each page commits a second time, which must change nothing. */
    @Test fun theFirstBoxThatFillsThePageGivesTheColour() = everyPageHasItsColour(PAGES)

    /** Unlike before #1099: a page that is one list has the colour of the list. */
    @Test fun aListThatFillsThePageGivesItsColour() =
        everyPageHasItsColour(listOf(Triple("a list with a colour", DARK, list(ON_DARK, row = ON_RED))))

    /** Unlike before #1099: the window does not follow the rows that scroll by. */
    @Test fun aRowOfAListDoesNot() = everyPageHasItsColour(listOf(Triple("a row with a colour", WHITE, list("", row = ON_DARK))))

    private fun everyPageHasItsColour(pages: List<Triple<String, String, String>>) {
        val wrong = pages.mapNotNull { (name, expected, page) ->
            val root = show(page, 280, 160, 24, 120, coloursWindow = false)
            var found = 0
            main { root.scheduleIntrinsicCommit() }
            main {
                found = root.lastSyncedPageBg
                root.destroy()
            }
            if (found == Color.parseColor(expected)) null else "$name: expected $expected, found #${Integer.toHexString(found)}"
        }
        assertEquals(emptyList<String>(), wrong)
    }

    private companion object {
        const val VIEW = 0
        const val TEXT = 1
        const val IMAGE = 2
        const val SCROLL_VIEW = 3
        const val DARK = "#101014"
        const val WHITE = "#ffffff"
        /** The size of the page, from `W` and `H` of its script. */
        const val WHOLE = "width: \" + W + \"px; height: \" + H + \"px; flex-shrink: 0"
        const val FULL = "width: 280px; height: 160px; flex-shrink: 0"
        const val ON_DARK = "background-color: $DARK"
        const val ON_WHITE = "background-color: $WHITE"
        const val RED = "#ff0000"
        const val ON_RED = "background-color: $RED"

        val BOX = """
            var root = __bn.root();
            function box(parent, tag, style, inside) {
              var it = __bn.create(tag);
              __bn.attr(it, "style", style);
              if (inside) inside(it);
              __bn.insert(parent, it, null);
            }

        """.trimIndent()

        /** One line of the page's script. A box [inside] names its parent `it`. */
        fun box(parent: String, style: String, tag: Int = VIEW, inside: String = "") =
            "box($parent, $tag, \"$style\", function (it) { $inside });"

        /** [style] in [levels] boxes that fill the page and have no colour. */
        fun nested(levels: Int, style: String, parent: String = "root"): String =
            if (levels == 0) box(parent, style) else box(parent, FULL, inside = nested(levels - 1, style, "it"))

        /** A list that fills the page, with rows that do so too. The style numbers are: rows, their height, flags. */
        fun list(style: String, row: String) = """
            (function () {
              var list = __bn.create(4);
              __bn.attr(list, "style", "$FULL; $style");
              __bn.style(list, 110, 20, 0);
              __bn.style(list, 111, 160, 0);
              __bn.style(list, 113, 0, 0);
              __bn.handlers(list, 2);
              for (var i = 0; i < 3; i++) box(list, 0, "$FULL; $row");
              __bn.insert(root, list, null);
            })();
        """.trimIndent()

        /** Name, colour, page. */
        val PAGES = listOf(
            Triple("251 of 280 wide", WHITE, box("root", "width: 251px; height: 160px; $ON_DARK")),
            Triple("253 of 280 wide", DARK, box("root", "width: 253px; height: 160px; $ON_DARK")),
            Triple("119 of 160 high", WHITE, box("root", "width: 280px; height: 119px; $ON_DARK")),
            Triple("121 of 160 high", DARK, box("root", "width: 280px; height: 121px; $ON_DARK")),
            Triple("15 below the top", DARK, box("root", "width: 280px; height: 130px; margin-top: 15px; $ON_DARK")),
            Triple("17 below the top", WHITE, box("root", "width: 280px; height: 130px; margin-top: 17px; $ON_DARK")),
            Triple(
                "10 and 10 below the top", WHITE,
                box("root", "width: 280px; height: 150px; margin-top: 10px", inside = box("it", "width: 280px; height: 130px; margin-top: 10px; flex-shrink: 0; $ON_DARK")),
            ),
            Triple("alpha 128", WHITE, box("root", "$FULL; background-color: #10101480")),
            Triple("alpha 129", WHITE, box("root", "$FULL; background-color: #10101481")),
            Triple("on the third level", DARK, nested(2, "$FULL; $ON_DARK")),
            Triple("on the fourth level", WHITE, nested(3, "$FULL; $ON_DARK")),
            Triple("in a box with a colour", RED, box("root", "$FULL; $ON_DARK", inside = box("it", "$FULL; $ON_RED"))),
            Triple("after a small box", DARK, box("root", "width: 280px; height: 10px; $ON_RED") + box("root", "width: 280px; height: 150px; flex-shrink: 0; $ON_DARK")),
            Triple("before another that fills the page", DARK, box("root", "$FULL; $ON_DARK") + box("root", "$FULL; position: absolute; top: 0; left: 0; $ON_RED")),
            Triple("after one without a colour", DARK, box("root", FULL) + box("root", "$FULL; position: absolute; top: 0; left: 0; $ON_DARK")),
            Triple("opacity 0.005", WHITE, box("root", "$FULL; opacity: 0.005; $ON_DARK")),
            Triple("opacity 0.05", WHITE, box("root", "$FULL; opacity: 0.05; $ON_DARK")),
            Triple("display: none", WHITE, box("root", "$FULL; display: none; $ON_DARK")),
            Triple("visibility: hidden", WHITE, box("root", "$FULL; visibility: hidden; $ON_DARK")),
            Triple(
                "a visible box in a hidden one", DARK,
                box("root", "$FULL; visibility: hidden; $ON_RED", inside = box("it", "$FULL; visibility: visible; $ON_DARK")),
            ),
            Triple("a scroll view with a colour", DARK, box("root", "$FULL; $ON_DARK", tag = SCROLL_VIEW)),
            Triple("in a scroll view", DARK, box("root", FULL, tag = SCROLL_VIEW, inside = box("it", "$FULL; $ON_DARK"))),
            Triple("a text with a background", DARK, box("root", "$FULL; $ON_DARK", tag = TEXT)),
            Triple("an image with a background", WHITE, box("root", "$FULL; $ON_DARK", tag = IMAGE)),
            Triple("no background", WHITE, box("root", FULL)),
        )
    }
}
