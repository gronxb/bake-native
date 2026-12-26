package com.bakenative

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

private const val MIXED = "HI 국규"

/**
 * A text field draws its value and its placeholder with the fonts of `font-family` (#458). The page has a field and a
 * text with the same style, in a root that is smaller than the window and not at its corner, and both have to be equally
 * wide. The Korean font of the test has a larger em, so its characters are narrower than the system's.
 */
class TextFieldFontDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val folder = File(instrumentation.targetContext.cacheDir, "field-font")
    private val turn = turns++
    private val latin = "Field latin $turn"
    private val korean = "Field korean $turn"
    private lateinit var activity: ImeTestPlainActivity
    private lateinit var root: BakeNativeRootView

    @Before
    fun openPage() {
        BakeNativeRootView.registerFont(latin, fontCopy("fonts/face/BakeFace-Regular.ttf", File(folder, "latin-$turn.ttf"), 2048))
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
    }

    @After
    fun closePage() {
        instrumentation.runOnMainSync { activity.finish() }
        folder.deleteRecursively()
    }

    private fun registerKorean() {
        val file = fontCopy("fonts/BakeCorpusSans-Regular.ttf", File(folder, "korean-$turn.ttf"), 4096)
        instrumentation.runOnMainSync { BakeNativeRootView.registerFont(korean, file) }
    }

    /** [attribute] of the field is [text], or the field is empty. */
    private fun show(attribute: String?, text: String) = instrumentation.runOnMainSync {
        val dp = activity.resources.displayMetrics.density
        root = BakeNativeRootView(activity)
        val place = FrameLayout.LayoutParams((300 * dp).toInt(), (160 * dp).toInt())
        place.leftMargin = (24 * dp).toInt()
        place.topMargin = (120 * dp).toInt()
        activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
        root.loadBundle(
            null,
            """
            var css = '.line { font-size: 40px; color: #000; width: 300px; height: 70px; font-family: "$latin", "$korean"; ' +
              'border-width: 0; padding: 0; background-color: transparent; } .line::placeholder { color: #000 }';
            if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
            var text = __bn.create(1), field = __bn.create(5);
            [text, field].forEach(function (node) {
              __bn.className(node, 'line');
              __bn.insert(__bn.root(), node, null);
            });
            __bn.text(text, '$text');
            ${if (attribute == null) "" else "__bn.attr(field, '$attribute', '$text');"}
            __bn.commit();
            """.trimIndent().toByteArray(),
            300f, 160f,
        )
        root.hydrate()
    }

    private fun settle() {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    private fun <T : View> search(view: View, type: Class<T>): T? = if (type.isInstance(view)) type.cast(view)
        else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { search(g.getChildAt(it), type) } }

    private inline fun <reified T : View> find(): T =
        checkNotNull(search(root, T::class.java)) { "SETUP: no ${T::class.java.simpleName}" }

    /** From the first to the last column with ink, px. On the main thread. */
    private fun inkWidth(view: View): Int {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        val row = IntArray(view.width * view.height)
        bitmap.getPixels(row, 0, view.width, 0, 0, view.width, view.height)
        val columns = (0 until view.width).filter { x -> (0 until view.height).any { Color.alpha(row[it * view.width + x]) > 64 } }
        return if (columns.isEmpty()) 0 else columns.last() - columns.first() + 1
    }

    /** The width of the ink in the field and in the text. */
    private fun widths(): Pair<Int, Int> {
        settle()
        var widths = 0 to 0
        var box = 0
        instrumentation.runOnMainSync {
            val field = find<BakeTextInput>().apply { isCursorVisible = false }
            widths = inkWidth(field) to inkWidth(find<BakeText>())
            box = field.width
        }
        assertTrue("SETUP: the text is drawn", widths.second > 0)
        // A border or a background would count as ink, and the letters could not be measured.
        assertTrue("SETUP: the ink of the field is ${widths.first} px wide, and so is its box ($box px)", widths.first < box - 10)
        return widths
    }

    private fun checkSameWidth(what: String) {
        val (field, text) = widths()
        assertTrue("$what is $field px wide, the same text is $text px", abs(field - text) <= 2)
    }

    @Test
    fun theValueTakesTheFontsOfTheList() {
        registerKorean()
        show("value", MIXED)
        checkSameWidth("the value")
    }

    @Test
    fun thePlaceholderTakesTheFontsOfTheList() {
        registerKorean()
        show("placeholder", MIXED)
        checkSameWidth("the placeholder")
    }

    /** The field is on screen in the system's Korean font, and then the app registers the one that the list names. */
    @Test
    fun aFontRegisteredLateReachesTheField() {
        show("value", MIXED)
        val before = widths()
        registerKorean()
        val after = widths()
        assertTrue("SETUP: the text took the new font: $before, $after", before.second - after.second > 10)
        checkSameWidth("the value")
    }

    /**
     * 한 in its steps, back and again. The test font has 한 but not ㅎ and 하, so each step changes the font inside the
     * open syllable. It goes through the field's own input connection, not through a keyboard app.
     */
    @Test
    fun anOpenSyllableStaysOpenWhenItsFontChanges() {
        registerKorean()
        show(null, "HI 한")
        settle()
        instrumentation.runOnMainSync {
            val field = find<BakeTextInput>()
            assertTrue("SETUP: focus", field.requestFocus())
            val keyboard = checkNotNull(field.onCreateInputConnection(EditorInfo()))
            keyboard.commitText("HI ", 1)
            for (step in listOf("ㅎ", "하", "한", "하", "ㅎ", "하", "한")) {
                if (Build.VERSION.SDK_INT >= 33) keyboard.setComposingText(step, 1, null) else keyboard.setComposingText(step, 1)
                val text = field.text!!
                val open = BaseInputConnection.getComposingSpanStart(text) to BaseInputConnection.getComposingSpanEnd(text)
                assertEquals("the value and the open part after $step", "HI $step" to (3 to 4), text.toString() to open)
            }
            keyboard.finishComposingText()
            assertEquals("HI 한", field.text.toString())
            field.clearFocus()
        }
        checkSameWidth("the typed value")
    }

    private companion object {
        var turns = 0
    }
}
