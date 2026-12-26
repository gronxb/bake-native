package com.bakenative

import android.app.Activity
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CopyOnWriteArrayList
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Android itself sends the memory warning to a visible app, and Hermes collects a removed page (#547). Neither the test
 * nor the app calls a trim. Needs the JNI libraries.
 */
@Suppress("DEPRECATION")
class MemoryWarningDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val activity: Activity = instrumentation.startActivitySync(
        Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    private val levels = CopyOnWriteArrayList<Int>()
    private var page: MemoryPage? = null

    /** What the system tells the app, beside the listener of the product. */
    private val ear = object : ComponentCallbacks2 {
        override fun onTrimMemory(level: Int) {
            Log.i(MemoryPage.TAG, "the system sent level $level")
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

    private fun collections(): Int = main { page!!.collections() }

    @After
    fun finish() = main {
        activity.applicationContext.unregisterComponentCallbacks(ear)
        page?.close()
        activity.finish()
    }

    @Test
    fun aWarningOfTheSystemCollectsARemovedPage() {
        assumeTrue("from Android 14 on a visible app gets no such warning", Build.VERSION.SDK_INT < 34)
        main {
            activity.applicationContext.registerComponentCallbacks(ear)
            page = MemoryPage(activity)
        }
        SystemClock.sleep(500)
        main { page!!.open() }
        main { page!!.remove() }

        val before = collections()
        SystemClock.sleep(1000)
        assertEquals("SETUP: an idle page collects nothing", before, collections())
        assertEquals("SETUP: no warning yet", emptyList<Int>(), levels.toList())
        Log.i(MemoryPage.TAG, "no warning yet: $before collections")

        val process = activity.applicationInfo.processName
        val answer = instrumentation.uiAutomation.executeShellCommand("am send-trim-memory $process RUNNING_CRITICAL")
        ParcelFileDescriptor.AutoCloseInputStream(answer).use { it.readBytes() }

        waitFor("the system tells the app") { ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL in levels }
        waitFor("Hermes collects") { collections() > before }
        Log.i(MemoryPage.TAG, "after the warning: ${collections()} collections")
    }
}
