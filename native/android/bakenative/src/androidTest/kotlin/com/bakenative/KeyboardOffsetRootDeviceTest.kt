package com.bakenative

import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager.LayoutParams
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * What follows the keyboard, and the focused field, in a root that is smaller than the window and not at its corner. The
 * keyboard is the system's, and the system also says where it starts. The core has its JNI libraries, and the page is made
 * with `__bn`. iOS has the same pages in `KeyboardOffsetRootTests`.
 */
class KeyboardOffsetRootDeviceTest {
    private lateinit var screen: ImeTestScreen
    private lateinit var root: BakeNativeRootView
    private var dp = 1f

    /** What the page heard from its field. */
    private val heard = mutableListOf<String>()

    @Before
    fun openWindow() {
        // The window keeps its size: only the page makes room for the keyboard.
        screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING, ImeTestPlainActivity::class.java)
        dp = screen.activity.resources.displayMetrics.density
    }

    @After
    fun closeWindow() {
        screen.main { if (::root.isInitialized) root.destroy() }
        screen.close()
    }

    private fun px(value: Int) = (value * dp).roundToInt()

    private fun <T : View> find(view: View, matches: (View) -> T?): T? =
        matches(view) ?: (view as? ViewGroup)?.let { group ->
            (0 until group.childCount).firstNotNullOfOrNull { find(group.getChildAt(it), matches) }
        }

    private fun field(): BakeTextInput? = find(root) { it as? BakeTextInput }

    /** The first box with [width] dp. Each box of a page has a width of its own. */
    private fun box(width: Int): View =
        checkNotNull(find(root) { view -> view.takeIf { it !== root && abs(it.width - px(width)) <= 1 } }) { "no box of $width dp" }

    /** The upper and the lower edge on the screen, with the transforms of all views around it. */
    private fun edges(view: View): List<Int> = IntArray(2).also(view::getLocationOnScreen)[1].let { listOf(it, it + view.height) }

    private fun edges(width: Int): List<Int> = screen.read { edges(box(width)) }

    /** A root of 300 x 360 dp, 24 dp from the left, that ends 40 dp above the end of the window's content. */
    private fun show(page: String) {
        screen.main {
            root = BakeNativeRootView(screen.activity)
            root.registerModule("Field") { type, _ -> heard += type; "" }
            val place = FrameLayout.LayoutParams(px(300), px(360))
            place.leftMargin = px(24)
            place.topMargin = screen.parent.height - px(400)
            screen.parent.addView(root, place)
            root.loadBundle(null, (NODE + page + "\n__bn.commit();").toByteArray(), 300f, 360f)
            root.hydrate()
        }
        screen.waitFor("the page has its field") { (field()?.width ?: 0) > 0 }
        SystemClock.sleep(300)
        val (top, bottom) = screen.read { edges(root) }
        assertTrue("SETUP: the root is at $top..$bottom", top > 0 && bottom < screen.read { edges(screen.decor)[1] })
    }

    /** Opens the keyboard on the field, and returns where it starts. */
    private fun openKeyboard(): Int {
        screen.openKeyboard(checkNotNull(screen.read { field() }))
        val start = screen.keyboardTop()
        val (top, bottom) = screen.read { edges(root) }
        assertEquals("SETUP: the page heard of the focus", listOf("focus"), screen.read { heard.toList() })
        assertTrue("SETUP: the keyboard starts at $start, in the root at $top..$bottom", start in top + 1 until bottom)
        return start
    }

    private fun closeKeyboard() {
        screen.back()
        screen.waitForKeyboard(false)
    }

    private fun assertNear(what: String, expected: List<Int>, actual: List<Int>) =
        assertTrue("$what: expected $expected, was $actual", expected.zip(actual).all { (a, b) -> abs(a - b) <= 1 })

    /** A bar at the end of the root > a plain box > a scroll view > a row and the field. */
    @Test
    fun theScrollViewOfABarGoesWithItToTheKeyboard() {
        show(
            """
            var bar = node(__bn.root(), VIEW, "position: absolute; left: 0; bottom: 0; width: 290px; height: 100px");
            var card = node(bar, VIEW, "width: 280px; height: 100px");
            var scroll = node(card, SCROLL, "position: relative; width: 270px; height: 100px");
            node(scroll, VIEW, "width: 260px; height: 30px; flex-shrink: 0");
            field(scroll, "box-sizing: border-box; width: 250px; height: 40px; flex-shrink: 0");
            __bn.bindKeyboard(bar, STICKY, 0, 0);
            """,
        )
        val boxes = listOf(290, 270, 260, 250)
        val closed = boxes.map { edges(it) }
        assertNear("SETUP: the bar ends where the root does", listOf(screen.read { edges(root)[1] }), listOf(closed[0][1]))
        val start = openKeyboard()
        val up = closed[0][1] - start
        for ((i, width) in boxes.withIndex()) assertNear("$width dp, open", closed[i].map { it - up }, edges(width))
        closeKeyboard()
        for ((i, width) in boxes.withIndex()) assertNear("$width dp, closed again", closed[i], edges(width))
    }

    /** `KeyboardAvoidingView` with `padding` > a scroll view that fills it > a field near the end of what shows. */
    @Test
    fun theFieldOfAShorterScrollViewEndsAtTheKeyboard() {
        show(
            """
            var around = node(__bn.root(), VIEW, "width: 300px; height: 360px");
            var scroll = node(around, SCROLL, "position: relative; width: 290px; flex: 1; min-height: 0");
            var content = node(scroll, VIEW, "width: 280px; height: 1000px; flex-shrink: 0");
            field(content, "position: absolute; top: 310px; left: 0; box-sizing: border-box; width: 250px; height: 40px");
            __bn.bindKeyboard(around, PADDING, 0, 0);
            """,
        )
        val closed = edges(250)
        val (top, bottom) = screen.read { edges(root) }
        assertNear("SETUP: the field shows whole", listOf(top + px(310), top + px(350)), closed)
        val start = openKeyboard()
        assertTrue("SETUP: the keyboard starts at $start, and the field ended at ${closed[1]}", start < closed[1])
        assertNear("the scroll view, open", listOf(top, start), edges(290))
        assertNear("the field, open", listOf(start - px(40), start), edges(250))
        closeKeyboard()
        assertNear("the scroll view, closed again", listOf(top, bottom), edges(290))
        assertNear("the field stays where it was scrolled to", listOf(start - px(40), start), edges(250))
    }

    private companion object {
        const val NODE = """
            function node(parent, kind, style) {
              var made = __bn.create(kind);
              __bn.attr(made, "style", style);
              __bn.insert(parent, made, null);
              return made;
            }
            var VIEW = 0, SCROLL = 3, FIELD = 5, PADDING = 1, STICKY = 4;
            // The core hears of the focus as from the shared driver (`native-events.js`, `events.js`): each text field has
            // these handlers, and the page reports what the host did.
            function field(parent, style) {
              var made = node(parent, FIELD, style), key = __bn.key(made);
              __bn.handlers(made, ${HANDLER_FOCUS or HANDLER_BLUR});
              __bnDispatch = function (at, type) {
                if (at === key && (type === "focus" || type === "blur")) {
                  __bn.focusReport(made, type === "focus");
                  __bn.invokeModule("Field", type, []);
                }
                return 0;
              };
            }
        """
    }
}
