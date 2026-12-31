package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * The three places where `destroy()` used to free what still ran (#890): inside a module method, while the core makes
 * the views of the first screen, and while it gives them another size. In the last two no JavaScript is on the stack.
 * A read of freed memory often goes unnoticed. To overwrite it, start the app with
 * `su 0 setprop wrap.com.bakenative.test 'LIBC_DEBUG_MALLOC_OPTIONS=fill_on_free\ verbose logwrapper'`; logcat then says
 * "malloc debug enabled". Needs the JNI libraries.
 */
class CloseCrashDeviceTest {
    private enum class Place { MODULE, FIRST_SCREEN, RESIZE }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var parent: FrameLayout
    private var made: (() -> Unit)? = null
    private var resized: (() -> Unit)? = null

    /** A view of the app that closes the screen when it gets another width. */
    private inner class ClosingView : View(activity) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            if (oldw > 0 && w != oldw) resized?.invoke()
        }
    }

    @Before fun open() {
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            parent = FrameLayout(activity)
            activity.setContentView(parent)
            BakeNativeCustomViewRegistry.register(VIEW) { made?.invoke(); ClosingView() }
        }
    }

    @After fun finish() = main { activity.finish() }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun rest() {
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
    }

    private fun addRoot(top: Int): BakeNativeRootView {
        val dp = activity.resources.displayMetrics.density
        val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
        size.leftMargin = (24 * dp).toInt()
        size.topMargin = (top * dp).toInt()
        return BakeNativeRootView(activity).also { parent.addView(it, size) }
    }

    private fun press(root: BakeNativeRootView) {
        fun first(view: View): View? =
            if (view.hasOnClickListeners()) view
            else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { first(g.getChildAt(it)) } }
        assertTrue(checkNotNull(first(root)).performClick())
    }

    private fun check(place: Place, second: Boolean) {
        val calls = mutableListOf<String>()
        val otherCalls = mutableListOf<String>()
        var closes = 0
        lateinit var root: BakeNativeRootView
        var other: BakeNativeRootView? = null
        val close = {
            if (closes++ == 0) {
                root.destroy()
                // Android's own `FrameLayout` does not allow it while it lays out its children.
                if (place == Place.RESIZE) parent.post { parent.removeView(root) } else parent.removeView(root)
            }
        }
        main {
            root = addRoot(top = 120)
            root.registerModule("Screen") { method, _ -> calls += method; if (method == "press") close(); null }
            if (second) {
                other = addRoot(top = 320).also {
                    it.registerModule("Screen") { method, _ -> otherCalls += method; null }
                    it.loadBundle(null, app(null), 280f, 160f)
                    it.hydrate()
                }
            }
            if (place == Place.FIRST_SCREEN) made = close
            val app = app(place)
            root.loadBundle(if (place == Place.FIRST_SCREEN) firstScreen(app) else null, app, 280f, 160f)
            root.hydrate()
        }
        rest()
        if (place == Place.MODULE) main { press(root) }
        if (place == Place.RESIZE) {
            resized = close
            main { root.layoutParams = root.layoutParams.apply { width -= 40 } }
        }
        rest()
        made = null
        resized = null
        assertTrue(closes > 0)
        assertEquals(if (place == Place.MODULE) listOf("press", "after 3") else emptyList<String>(), calls)
        other?.let {
            main { press(it) }
            assertEquals("the other root still answers", listOf("press", "after 3"), otherCalls)
            main { it.destroy() }
        }
    }

    @Test fun module() = check(Place.MODULE, second = false)
    @Test fun moduleSecondRoot() = check(Place.MODULE, second = true)
    @Test fun firstScreen() = check(Place.FIRST_SCREEN, second = false)
    @Test fun firstScreenSecondRoot() = check(Place.FIRST_SCREEN, second = true)
    @Test fun resize() = check(Place.RESIZE, second = false)
    @Test fun resizeSecondRoot() = check(Place.RESIZE, second = true)

    /** The host does not go on with a closed root, and a web view that the core still makes gets its end. */
    @Test fun aCloseDuringTheFirstScreenStopsThere() {
        lateinit var root: BakeNativeRootView
        var metrics = 0
        main {
            root = addRoot(top = 120)
            root.onMetricsUpdated = { metrics++ }
            made = { root.destroy() }
            val app = app(null)
            root.loadBundle(firstScreen(app, second = BakeNativeCustomViewRegistry.typeIdFor("WebView")), app, 280f, 160f)
        }
        rest()
        assertEquals(0, metrics)
        assertTrue("the web view was made", root.host.viewsCreated >= 2)
        assertTrue("and ended", root.host.webViews.isEmpty())
    }

    private companion object {
        const val VIEW = "CloseCrashView"

        fun app(place: Place?) = """
            var root = __bn.root(), box = __bn.create(0);
            __bn.style(box, 3, 120, 0);
            __bn.style(box, 4, 80, 0);
            __bn.handlers(box, 1);
            __bn.insert(root, box, null);
            if ("$place" === "RESIZE") {
              var own = __bn.createCustom(${BakeNativeCustomViewRegistry.typeIdFor(VIEW)});
              __bn.style(own, 4, 20, 0);
              __bn.insert(root, own, null);
            }
            globalThis.__bnDispatch = function (key, type) {
              if (type === "press") {
                __bn.invokeModule("Screen", "press", []);
                __bn.invokeModule("Screen", "after " + [1, 2, 3].map(function (n) { return { n: n }; }).length, []);
              }
              return 0;
            };
            __bn.commit();
        """.trimIndent().toByteArray()

        /** A binary `.baked` file (`bake-core/src/baked.rs`): the app's view, then two boxes or a view of type [second] and a box. */
        fun firstScreen(bundle: ByteArray, second: Int = 0): ByteArray {
            val types = listOf(BakeNativeCustomViewRegistry.typeIdFor(VIEW), second, 0)
            val nodes = 80
            val styles = nodes + 3 * 48
            val end = styles + 3 * 12
            var identity = -0x340d631b7bdddcdbL
            for (byte in bundle.takeLast(20)) identity = (identity xor (byte.toLong() and 0xff)) * 0x100000001b3L
            val out = ByteBuffer.allocate(end).order(ByteOrder.LITTLE_ENDIAN)
            out.putInt(BAKED_MAGIC).putShort(2).putShort(0).putInt(3).putShort(3).putShort(4).putLong(identity)
            out.putFloat(280f).putFloat(160f).putInt(nodes).putInt(styles).putInt(end).putInt(0).putInt(end).putInt(0)
            out.putInt(3).putInt(end).putInt(0)
            for (i in 0 until 3) {
                out.position(nodes + i * 48)
                out.put(if (types[i] != 0) 12 else 0).put(0).putShort(0).putInt(-1).putInt(i).putShort(1)
                out.putShort(types[i].toShort())
                out.position(styles + i * 12)
                out.putShort(4).put(0).put(0).putDouble(20.0)
            }
            return out.array()
        }

        const val BAKED_MAGIC = 0x42324E42
    }
}
