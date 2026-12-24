package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.util.Log
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Probe for #715, no fix: a module method that closes its own screen, called from JavaScript. The runtime is freed while
 * its own code is still on the stack. Needs the JNI libraries. `tools/probe-715/android.ts` runs each test in a process
 * of its own. One line `PROBE …` in the log says what happened up to the end.
 */
class CloseFromModuleTest {
    private enum class Caller { press, effect, timer, promise, outside, resize }

    /** The host's screen, which opens and closes the root as the Android guide does. */
    private class Screen(val parent: FrameLayout) {
        var root: BakeNativeRootView? = null
        var closes = 0
        var answers = 0
        val logs = mutableListOf<String>()

        fun close() {
            closes += 1
            val old = root ?: return
            root = null
            old.destroy()
            parent.removeView(old)
        }
    }

    /**
     * No JavaScript here: the app gives the root another size, the core lays the page out and gives this view its new
     * size, and the view closes the screen. The core is still on the stack.
     */
    private class ClosesWhenResized(activity: Activity, val screen: () -> Screen?) : View(activity) {
        override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
            if (oldw > 0 && w != oldw) screen()?.close()
        }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity

    private fun app(caller: Caller) = """
        var root = __bn.root(), box = __bn.create(0);
        __bn.style(box, 3, 120, 0);
        __bn.style(box, 4, 80, 0);
        __bn.handlers(box, 1);
        __bn.insert(root, box, null);
        if ("$caller" === "resize") {
          var own = __bn.createCustom(${BakeNativeCustomViewRegistry.typeIdFor(NAME)});
          __bn.style(own, 4, 20, 0);
          __bn.insert(root, own, null);
        }
        var written = 0;
        function close() {
          __bn.invokeModule("Screen", "close", []);
          written = [1, 2, 3].map(function (n) { return { n: n }; }).length;
          console.log("after:" + written + ":" + __bn.invokeModule("Screen", "ask", []));
        }
        globalThis.__bnDispatch = function (key, type) {
          if (type !== "press") return 0;
          console.log("pressed");
          if ("$caller" === "press") close();
          return 0;
        };
        __bn.commit();
        if ("$caller" === "effect") close();
        if ("$caller" === "timer") setTimeout(close, 20);
        if ("$caller" === "promise") __bn.invokeModule("Later", "answer", []).then(close);
    """.trimIndent()

    private fun open(caller: Caller, parent: FrameLayout, left: Int, top: Int): Screen {
        val screen = Screen(parent)
        val root = BakeNativeRootView(activity)
        val dp = activity.resources.displayMetrics.density
        screen.root = root
        root.registerModule("Screen") { method, _ ->
            if (method == "close") screen.close() else screen.answers += 1
            method
        }
        root.registerAsyncModule("Later") { _, _, resolve, _ -> root.postDelayed({ resolve("late") }, 20) }
        root.host.onConsoleLog = { _, text -> screen.logs += text }
        val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
        size.leftMargin = (left * dp).toInt()
        size.topMargin = (top * dp).toInt()
        parent.addView(root, size)
        root.loadBundle(null, app(caller).toByteArray(), 280f, 160f)
        // Without a first frame of its own the app starts at once; ask for it anyway.
        screen.root?.hydrate()
        return screen
    }

    /** A finger on the box, through the window, so that every view on the way is on the stack. */
    private fun press(screen: Screen) {
        val root = checkNotNull(screen.root)
        fun first(view: View): View? =
            if (view.hasOnClickListeners()) view
            else (view as? ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { first(g.getChildAt(it)) } }
        val box = first(root)
        assertNotNull("the box of the page", box)
        val at = IntArray(2).also(box!!::getLocationInWindow)
        assertTrue("the root is not at the corner of the window", at[0] > 0 && at[1] > 0)
        val x = at[0] + box.width / 2f
        val y = at[1] + box.height / 2f
        val down = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0)
            event.source = InputDevice.SOURCE_TOUCHSCREEN
            activity.window.decorView.dispatchTouchEvent(event)
            event.recycle()
        }
    }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    private fun rest(ms: Long) {
        SystemClock.sleep(ms)
        instrumentation.waitForIdleSync()
    }

    private fun run(caller: Caller, second: Boolean) {
        // The log can still hold lines of the try before: this one is found by its token and its process.
        val token = InstrumentationRegistry.getArguments().getString("probe")
        Log.i("PROBE715", "TRY $token")
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        var opened: Screen? = null
        var other: Screen? = null
        lateinit var parent: FrameLayout
        main {
            parent = FrameLayout(activity)
            activity.setContentView(parent)
        }
        rest(200)
        main {
            BakeNativeCustomViewRegistry.register(NAME) { ClosesWhenResized(activity) { opened } }
            if (second) other = open(Caller.outside, parent, 40, 320)
            opened = open(caller, parent, 24, 120)
        }
        val screen = checkNotNull(opened)
        rest(300)
        if (caller == Caller.press || caller == Caller.outside) main { press(screen) }
        rest(300)
        if (caller == Caller.outside) {
            assertEquals(listOf("pressed"), screen.logs)
            main { screen.close() }
        }
        if (caller == Caller.resize) main {
            val root = checkNotNull(screen.root)
            root.layoutParams = root.layoutParams.apply { width -= 40 }
        }
        rest(500)
        assertEquals("the module closed the screen", 1, screen.closes)
        other?.let {
            main { press(it) }
            rest(300)
            assertEquals("the other root still answers", listOf("pressed"), it.logs)
        }
        Runtime.getRuntime().gc()
        rest(300)
        Log.i("PROBE715", "PROBE $token answersAfter=${screen.answers} logs=${screen.logs}")
        main { other?.close() }
        rest(200)
        main { activity.finish() }
    }

    @Test fun press() = run(Caller.press, second = false)
    @Test fun pressSecond() = run(Caller.press, second = true)
    @Test fun effect() = run(Caller.effect, second = false)
    @Test fun effectSecond() = run(Caller.effect, second = true)
    @Test fun timer() = run(Caller.timer, second = false)
    @Test fun timerSecond() = run(Caller.timer, second = true)
    @Test fun promise() = run(Caller.promise, second = false)
    @Test fun promiseSecond() = run(Caller.promise, second = true)
    @Test fun outside() = run(Caller.outside, second = false)
    @Test fun outsideSecond() = run(Caller.outside, second = true)
    @Test fun resize() = run(Caller.resize, second = false)
    @Test fun resizeSecond() = run(Caller.resize, second = true)

    private companion object { const val NAME = "ProbeClosesWhenResized" }
}
