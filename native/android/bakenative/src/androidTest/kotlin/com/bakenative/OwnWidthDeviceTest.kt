package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlin.math.abs
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * A word in a box of exactly its own width stays on one line, from the core through this host's own measure (#532), at the
 * scale of the device and in its own font. `OwnWidthTest` has the other scales. Needs the JNI libraries.
 */
class OwnWidthDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val density = activity.resources.displayMetrics.density
    private val words = (90..200).flatMap { tenths -> listOf("Mina", "Kim", "extraordinary").map { it to tenths / 10f } }

    private fun px(dp: Int) = (dp * density).toInt()

    @After
    fun finish() {
        BakeTypefaceCache.setDefaultFamily(null)
        instrumentation.runOnMainSync { activity.finish() }
    }

    /** The texts in the order of the page, in a root that is smaller than the window and not at its corner. */
    private fun show(): List<BakeText> {
        val rows = words.joinToString(",") { (word, size) -> "[\"$word\", $size]" }
        val page = """
            var column = __bn.create(0);
            __bn.attr(column, "style", "position: absolute; display: flex; flex-direction: column; align-items: flex-start");
            [$rows].forEach(function (row) {
              var text = __bn.create(1);
              __bn.attr(text, "style", "width: max-content; line-height: 20px; font-size: " + row[1] + "px");
              __bn.text(text, row[0]);
              __bn.insert(column, text, null);
            });
            __bn.insert(__bn.root(), column, null);
            __bn.commit();
        """.trimIndent()
        lateinit var root: BakeNativeRootView
        instrumentation.runOnMainSync {
            val parent = FrameLayout(activity)
            activity.setContentView(parent)
            root = BakeNativeRootView(activity)
            val size = FrameLayout.LayoutParams(px(280), px(300))
            size.leftMargin = px(24)
            size.topMargin = px(120)
            parent.addView(root, size)
            root.loadBundle(null, page.toByteArray(), 280f, 300f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        val texts = ArrayList<BakeText>()
        fun collect(view: View) {
            if (view is BakeText) texts.add(view)
            if (view is ViewGroup) for (i in 0 until view.childCount) collect(view.getChildAt(i))
        }
        instrumentation.runOnMainSync { collect(root) }
        return texts
    }

    private fun check(font: String) {
        val views = show()
        assertEquals("SETUP: the texts of the page", words.map { it.first }, views.map { it.textValue })
        var wrong = emptyList<String>()
        instrumentation.runOnMainSync {
            wrong = words.zip(views).mapNotNull { (row, view) ->
                val high = view.height / density
                val (word, size) = row
                "$word ${size}px in $font at $density: ${view.width}px wide, $high dp high, by the core: ${view.inlineFragments.size}"
                    .takeIf { abs(high - 20f) >= 1f || view.inlineFragments.isNotEmpty() }
            }
        }
        assertEquals(emptyList<String>(), wrong)
    }

    @Test
    fun aWordInTheSystemFontIsOnOneLineInABoxOfItsOwnWidth() = check("the system font")

    @Test
    fun aWordInAnAppFontIsOnOneLineInABoxOfItsOwnWidth() {
        val file = File(instrumentation.targetContext.cacheDir, "own-width.ttf")
        instrumentation.context.assets.open("BakeParitySans-Regular.ttf").use { from -> file.outputStream().use { from.copyTo(it) } }
        BakeTypefaceCache.registerFont("Own Width", file)
        BakeTypefaceCache.setDefaultFamily("Own Width")
        check("an app font")
    }
}
