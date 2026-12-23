package com.bakenative

import android.content.Intent
import android.view.Gravity
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Needs the native library: build-rust.sh puts it into the test app. */
class EmbeddedRootLocaleTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    /** An app in English and Arabic: a row with one 40 dp child. */
    private fun bundle(name: String) = File(instrumentation.targetContext.cacheDir, "bn-locale-$name").apply {
        mkdirs()
        resolve("manifest.json").writeText("""{"app":"$name","locales":["en","ar"]}""")
        resolve("app.css").writeText(
            "body { margin: 0 } .row { flex-direction: row; width: 200px; height: 50px } " +
                ".child { width: 40px; height: 50px; background-color: #2563eb }",
        )
        resolve("app.js").writeText(
            """
            var app = globalThis.__bakeAppLocale;
            console.log([app.tag, app.dir, app.host].join());
            var row = __bn.create(0), child = __bn.create(0);
            __bn.className(row, "row");
            __bn.className(child, "child");
            __bn.attr(child, "data-testid", "child");
            __bn.insert(row, child, null);
            __bn.insert(__bn.root(), row, null);
            __bn.commit();
            """.trimIndent(),
        )
    }

    /** Two cards in one window, neither at its corner: each has the direction of its own language. */
    @Test fun eachEmbeddedRootHasTheDirectionOfItsOwnLanguage() {
        val intent = Intent(instrumentation.targetContext, DialogAlertActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity = instrumentation.startActivitySync(intent)
        val density = activity.resources.displayMetrics.density
        val said = mutableMapOf<String, String>()
        val roots = mutableMapOf<String, BakeNativeRootView>()
        try {
            instrumentation.runOnMainSync {
                val content = FrameLayout(activity)
                activity.setContentView(content)
                for ((language, top) in listOf("ar" to 120, "en" to 400)) {
                    val root = BakeNativeRootView(activity)
                    roots[language] = root
                    val place = FrameLayout.LayoutParams((200 * density).toInt(), (100 * density).toInt(), Gravity.TOP or Gravity.LEFT)
                    place.leftMargin = (30 * density).toInt()
                    place.topMargin = (top * density).toInt()
                    content.addView(root, place)
                    root.host.onConsoleLog = { _, message -> said[language] = message }
                    root.language = language
                    root.loadBundle(bundle(language), 200f, 100f)
                }
            }
            // The bundle starts after the first frame.
            val end = System.currentTimeMillis() + 10_000
            while (said.size < 2 && System.currentTimeMillis() < end) Thread.sleep(50)
            instrumentation.waitForIdleSync()
            instrumentation.runOnMainSync {
                assertEquals("ar,rtl,BakeNativeRootView.language", said["ar"])
                assertEquals("en,ltr,BakeNativeRootView.language", said["en"])
                for ((language, left) in listOf("ar" to 200 - 40, "en" to 0)) {
                    val root = roots.getValue(language)
                    val child = root.transitionSource("child")
                    assertNotNull(language, child)
                    val (rootAt, childAt) = IntArray(2).also(root::getLocationInWindow) to IntArray(2).also(child!!::getLocationInWindow)
                    assertTrue("the root is not at the window's corner", rootAt[0] > 0 && rootAt[1] > 0)
                    assertEquals(language, left * density, (childAt[0] - rootAt[0]).toFloat(), 1f)
                }
                // A running root keeps its language.
                roots.getValue("ar").language = "en"
                assertTrue(roots.getValue("ar").locale.rtl)
            }
        } finally {
            instrumentation.runOnMainSync {
                roots.values.forEach { it.destroy() }
                activity.finish()
            }
        }
    }
}
