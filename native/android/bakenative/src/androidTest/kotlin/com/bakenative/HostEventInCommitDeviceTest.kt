package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A field with the focus leaves the page in a commit that the host starts by itself, with a real core and a real
 * Hermes. The root is offset and smaller than its window. Needs the JNI libraries.
 */
class HostEventInCommitDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val heard = ArrayList<String>()
    private lateinit var activity: Activity
    private lateinit var root: BakeNativeRootView

    @Before
    fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            val window = FrameLayout(activity)
            activity.setContentView(window)
            root = BakeNativeRootView(activity)
            window.addView(root, size(280))
            root.registerModule("Notes") { _, args -> heard += args.first().toString(); null }
            root.loadBundle(null, APP.toByteArray(), 280f, 300f)
            root.hydrate()
        }
        rest()
        main {
            val field = checkNotNull(field(root))
            assertTrue("SETUP: the field has the focus", field.requestFocus())
            field.setText("Seoul")
        }
        rest()
        main { heard.clear() }
    }

    @After
    fun close() = main {
        root.destroy()
        activity.finish()
    }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    private fun rest() {
        SystemClock.sleep(400)
        instrumentation.waitForIdleSync()
    }

    private fun size(widthDp: Int): FrameLayout.LayoutParams {
        val dp = activity.resources.displayMetrics.density
        return FrameLayout.LayoutParams((widthDp * dp).toInt(), (300 * dp).toInt()).apply {
            leftMargin = (24 * dp).toInt()
            topMargin = (120 * dp).toInt()
        }
    }

    private fun field(view: View): BakeTextInput? =
        view as? BakeTextInput
            ?: (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { field(g.getChildAt(it)) } }

    /** At 240 wide the media query hides the row with the field. */
    @Test
    fun aFieldThatATurnHidesTellsChangeAndBlurAndThePageWorksOn() {
        main { root.layoutParams = size(240) }
        rest()
        assertEquals(listOf("change Seoul", "blur"), main { heard.toList() })

        main { root.sendEvent("count") }
        assertEquals("the handler's own writes", "rows 2", main { heard.last() })
        main { root.layoutParams = size(280) }
        rest()
        main { root.sendEvent("add") }
        main { root.sendEvent("count") }
        assertEquals("the page takes writes", "rows 3", main { heard.last() })
    }

    /** As in Chromium with React: a removed field has no listener any more. */
    @Test
    fun aFieldThatJavaScriptRemovesSaysNothing() {
        main { root.sendEvent("remove") }
        rest()
        assertEquals(emptyList<String>(), main { heard.toList() })
        main { root.sendEvent("add") }
        main { root.sendEvent("count") }
        assertEquals("rows 1", main { heard.last() })
    }

    private companion object {
        /** `add` also runs in the handler of `change`: it changes the page and commits. */
        val APP = """
            var b = __bn, root = b.root(), row = b.create(0), field = b.create(5), rows = [row];
            function tell(text) { b.invokeModule("Notes", "tell", [text]); }
            function add() {
              var box = b.create(0);
              b.attr(box, "style", "width: 40px; height: 20px; background-color: #0a84ff");
              b.insert(root, box, null);
              rows.push(box);
              b.commit();
            }
            b.stylesheet("@media (max-width: 260px) { .row { display: none } }");
            b.className(row, "row");
            b.attr(field, "style", "width: 200px; height: 40px");
            b.handlers(field, $FIELD_HANDLERS);
            b.insert(row, field, null);
            b.insert(root, row, null);
            var key = b.key(field);
            globalThis.__bnDispatch = function (at, type, payload, extra) {
              if (at !== key || (type !== "change" && type !== "blur")) return 0;
              tell(type === "change" ? "change " + extra : "blur");
              if (type === "change") add();
              return 0;
            };
            globalThis.__bnHostEvent = function (name) {
              if (name === "add") add();
              if (name === "count") tell("rows " + rows.length);
              if (name === "remove") { b.remove(root, row); rows.shift(); b.commit(); }
            };
            b.commit();
        """.trimIndent()
        private const val FIELD_HANDLERS = HANDLER_CHANGE or HANDLER_FOCUS or HANDLER_BLUR
    }
}
