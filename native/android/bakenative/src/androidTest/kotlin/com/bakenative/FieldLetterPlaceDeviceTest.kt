package com.bakenative

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A page with a `<Text>`, a field with the same value, a field with it as its placeholder and a text area with it twice, in
 * a root that is smaller than the window and not at its corner. The letters of all four have to stand at the same places.
 * The letters by themselves, the caret and the selection are in FieldLetterPlaceTest.
 */
class FieldLetterPlaceDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val file = File(instrumentation.targetContext.cacheDir, "field-letters.ttf")
    private lateinit var activity: ImeTestPlainActivity
    private lateinit var root: BakeNativeRootView

    private fun <T> read(value: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(value) }
        return result!!.getOrThrow()
    }

    private fun views(view: View): List<View> =
        listOf(view) + ((view as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { views(g.getChildAt(it)) } } ?: emptyList())

    @After
    fun close() = read {
        BakeNativeRootView.setDefaultFontFamily(null)
        activity.finish()
    }

    /** The first and the last column with ink, px. */
    private fun ink(view: View): Pair<Int, Int> {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        val pixels = IntArray(view.width * view.height)
        bitmap.getPixels(pixels, 0, view.width, 0, 0, view.width, view.height)
        val columns = (0 until view.width).filter { x -> (0 until view.height).any { Color.alpha(pixels[it * view.width + x]) > 64 } }
        assertTrue("SETUP: the letters are drawn, and no box around them", columns.isNotEmpty() && columns.size < view.width - 10)
        return columns.first() to columns.last()
    }

    @Test
    fun theLettersOfAFieldStandWhereATextHasThem() {
        instrumentation.context.assets.open("fonts/BakeCorpusSans-Regular.ttf").use { from -> file.outputStream().use(from::copyTo) }
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
        read {
            BakeNativeRootView.registerFont("Field letters", file)
            BakeNativeRootView.setDefaultFontFamily("Field letters")
        }
        for (value in listOf("Hamburgefonstivxyzwk", "같국규그꿉끝네는니다도라레로리면문바브스")) for (size in listOf(14, 16)) {
            show(value, size)
            SystemClock.sleep(500)
            read {
                val fields = views(root).filterIsInstance<BakeTextInput>().onEach { it.isCursorVisible = false }
                assertEquals("SETUP: a value, a placeholder and a text area", listOf(value, "", "$value\n$value"), fields.map { it.text.toString() })
                val text = ink(views(root).filterIsInstance<BakeText>().single())
                for ((what, field) in listOf("the value", "the placeholder", "the text area").zip(fields)) {
                    val own = ink(field)
                    assertTrue(
                        "$what at $size px has its letters at $own px, a text at $text: $value",
                        abs(own.first - text.first) <= 1 && abs(own.second - text.second) <= 1,
                    )
                }
            }
        }
    }

    private fun show(value: String, size: Int) = read {
        val dp = activity.resources.displayMetrics.density
        root = BakeNativeRootView(activity)
        val place = FrameLayout.LayoutParams((340 * dp).toInt(), (240 * dp).toInt())
        place.leftMargin = (24 * dp).toInt()
        place.topMargin = (120 * dp).toInt()
        activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
        root.loadBundle(
            null,
            """
            function tag(n) { for (var i = 0; i < __bn.tagCount(); i++) if (__bn.tagName(i) === n) return i; throw new Error('SETUP: no tag ' + n); }
            var css = '.line { font-size: ${size}px; color: #000; width: 340px; height: 60px; border-width: 0; padding: 0; ' +
              'background-color: transparent; } .line::placeholder { color: #000 }';
            if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
            function add(name) { var n = __bn.create(tag(name)); __bn.className(n, 'line'); __bn.insert(__bn.root(), n, null); return n; }
            __bn.text(add('Text'), '$value');
            __bn.attr(add('TextInput'), 'value', '$value');
            __bn.attr(add('TextInput'), 'placeholder', '$value');
            var area = add('TextInput');
            __bn.attr(area, 'multiline', true);
            __bn.attr(area, 'value', '$value\n$value');
            __bn.commit();
            """.trimIndent().toByteArray(),
            340f, 240f,
        )
        root.hydrate()
    }
}
