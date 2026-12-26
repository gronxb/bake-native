package com.bakenative

import android.app.Activity
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Android itself sends the memory warning, and Hermes collects a removed page (#547). Neither the test nor the app calls
 * a trim. Hermes counts its collections, and an idle page makes none. The root is smaller than the window and not at its
 * corner. Needs the JNI libraries.
 */
@Suppress("DEPRECATION")
class MemoryWarningDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val levels = CopyOnWriteArrayList<Int>()
    private val told = ArrayList<Int>()
    private var root: BakeNativeRootView? = null

    /** What the system tells the app, beside the listener of the product. */
    private val ear = object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
            Log.i(TAG, "the system sent level $level")
            levels += level
        }
        override fun onConfigurationChanged(newConfig: Configuration) = Unit
        @Deprecated("Android calls it before API 34")
        override fun onLowMemory() = Unit
    }

    /** Assertions run here: one on the main thread would end the whole run. */
    private fun <T> main(work: () -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching(work) }
        return result!!.getOrThrow()
    }

    private fun waitFor(what: String, done: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 10_000
        while (!done()) {
            assertTrue("not within 10 seconds: $what", SystemClock.uptimeMillis() < end)
            SystemClock.sleep(20)
        }
    }

    private fun collections(): Int = main {
        told.clear()
        root!!.sendEvent("count")
        told.single()
    }

    @After
    fun finish() = main {
        activity.applicationContext.unregisterComponentCallbacks(ear)
        root?.destroy()
        activity.finish()
    }

    @Test
    fun aWarningOfTheSystemCollectsARemovedPage() {
        assumeTrue("from Android 14 on a visible app gets no such warning", Build.VERSION.SDK_INT < 34)
        main {
            activity.applicationContext.registerComponentCallbacks(ear)
            val window = FrameLayout(activity)
            activity.setContentView(window)
            val dp = activity.resources.displayMetrics.density
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (300 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            val made = BakeNativeRootView(activity)
            root = made
            window.addView(made, size)
            made.registerModule("Notes") { _, args -> told += args.first().toString().toDouble().toInt(); null }
            made.loadBundle(null, APP.toByteArray(), 280f, 300f)
            made.hydrate()
        }
        SystemClock.sleep(500)
        main { root!!.sendEvent("open") }
        main { root!!.sendEvent("remove") }

        val before = collections()
        SystemClock.sleep(1000)
        assertEquals("SETUP: an idle page collects nothing", before, collections())
        assertEquals("SETUP: no warning yet", emptyList<Int>(), levels.toList())
        Log.i(TAG, "no warning yet: $before collections")

        val process = activity.applicationInfo.processName
        val answer = instrumentation.uiAutomation.executeShellCommand("am send-trim-memory $process RUNNING_CRITICAL")
        ParcelFileDescriptor.AutoCloseInputStream(answer).use { it.readBytes() }

        waitFor("the system tells the app") { ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL in levels }
        waitFor("Hermes collects") { collections() > before }
        Log.i(TAG, "after the warning: ${collections()} collections")
    }

    private companion object {
        const val TAG = "BakeMemoryWarning"
        val APP = """
            var b = __bn, root = b.root(), page = null;
            globalThis.__bnHostEvent = function (name) {
              if (name === "open") {
                page = b.create(0);
                b.attr(page, "style", "width: 280px; height: 300px; background-color: #0a84ff");
                for (var i = 0; i < 100; i++) b.insert(page, b.create(0), null);
                b.insert(root, page, null);
                b.commit();
              } else if (name === "remove") {
                b.remove(root, page);
                page = null;
                b.commit();
              } else if (name === "count") {
                b.invokeModule("Notes", "tell", [HermesInternal.getInstrumentedStats().js_numGCs]);
              }
            };
            b.commit();
        """.trimIndent()
    }
}
