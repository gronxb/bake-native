package com.bakenative

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import kotlin.math.abs

/**
 * A one-line field with `line-height: 1` is as high as a normal line of its font, as in Chromium (#1159), and Android
 * draws all of its letters in that height. The page has a `<Text>` with `line-height: normal` to compare the height
 * with, and a high field to compare the letters with.
 */
class FieldLineHeightDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val folder = File(instrumentation.targetContext.cacheDir, "field-line")
    private lateinit var activity: ImeTestPlainActivity
    private lateinit var root: BakeNativeRootView

    @Before
    fun openPage() {
        BakeNativeRootView.registerFont("Field line", fontCopy("fonts/face/BakeFace-Regular.ttf", File(folder, "line.ttf"), 2048))
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        ) as ImeTestPlainActivity
        instrumentation.runOnMainSync {
            val dp = activity.resources.displayMetrics.density
            root = BakeNativeRootView(activity)
            val place = FrameLayout.LayoutParams((300 * dp).toInt(), (300 * dp).toInt())
            place.leftMargin = (24 * dp).toInt()
            place.topMargin = (120 * dp).toInt()
            activity.setContentView(FrameLayout(activity).apply { addView(root, place) })
            root.loadBundle(
                null,
                """
                var css = '.line { font-size: 40px; color: #000; width: 280px; font-family: "Field line"; border-width: 0; ' +
                  'padding: 0; background-color: transparent; flex-shrink: 0 } ' +
                  '.normal { line-height: normal } .one { line-height: 1 } .high { height: 100px }';
                if (!__bn.stylesheet(css, 'app.css')) throw new Error('SETUP: the style sheet was refused');
                [[1, 'line normal'], [5, 'line one'], [5, 'line high'], [5, 'line normal']].forEach(function (one) {
                  var node = __bn.create(one[0]);
                  __bn.className(node, one[1]);
                  __bn.insert(__bn.root(), node, null);
                  if (one[0] === 1) __bn.text(node, 'Hg'); else __bn.attr(node, 'value', 'Hg');
                });
                __bn.commit();
                """.trimIndent().toByteArray(),
                300f, 300f,
            )
            root.hydrate()
        }
        instrumentation.waitForIdleSync()
    }

    @After
    fun closePage() {
        instrumentation.runOnMainSync { activity.finish() }
        folder.deleteRecursively()
    }

    private fun all(view: View): List<View> =
        listOf(view) + ((view as? ViewGroup)?.let { g -> (0 until g.childCount).flatMap { all(g.getChildAt(it)) } } ?: emptyList())

    /** The rows with ink, px. */
    private fun inkRows(view: View): Int {
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        val pixels = IntArray(view.width * view.height)
        bitmap.getPixels(pixels, 0, view.width, 0, 0, view.width, view.height)
        return (0 until view.height).count { y -> (0 until view.width).any { Color.alpha(pixels[y * view.width + it]) > 64 } }
    }

    @Test
    fun aLineHeightOfTheFontSizeGivesTheNormalLineAndCutsNoLetter() = instrumentation.runOnMainSync {
        val views = all(root)
        val text = views.filterIsInstance<BakeText>().single()
        val (one, high, normal) = views.filterIsInstance<BakeTextInput>().onEach { it.isCursorVisible = false }
        val fontSize = 40 * activity.resources.displayMetrics.density
        assertTrue("SETUP: a normal line (${text.height} px) is higher than the font size ($fontSize px)", text.height > fontSize + 2)
        assertTrue("the field is ${one.height} px high, a normal line ${text.height} px", abs(one.height - text.height) <= 1)
        // Its height came from the default font of the system before, also when the field had another one.
        assertTrue("line-height normal: the field is ${normal.height} px high, a <Text> ${text.height} px", abs(normal.height - text.height) <= 1)
        val whole = inkRows(high)
        assertTrue("SETUP: the letters are drawn, and nothing else is: $whole of ${high.height} rows", whole > fontSize / 2 && whole < high.height - 10)
        assertEquals("the rows of the letters", whole, inkRows(one))
        assertEquals("the rows of the letters with line-height normal", whole, inkRows(normal))
    }
}
