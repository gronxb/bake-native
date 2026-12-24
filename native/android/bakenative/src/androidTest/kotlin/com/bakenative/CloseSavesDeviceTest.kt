package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.SystemClock
import android.widget.FrameLayout
import androidx.test.platform.app.InstrumentationRegistry
import com.bakenative.modules.BakeNativeGenerated
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeSpecModule
import com.bakenative.modules.BakeNativeSubscription
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

/**
 * A root that closes runs the cleanups of its page first, and what they give to a module arrives (#715).
 * The root is smaller than the window and not at its corner. Needs the JNI libraries.
 */
class CloseSavesDeviceTest {
    private class Store(val file: File) : BakeNativeSpecModule("Store") {
        val saved = mutableListOf<String>()
        var releases = 0
        var active = 0
        private val text = listOf(BakeNativeMember.Parameter("text", "string", false))

        override fun members(): List<BakeNativeMember> = listOf(
            BakeNativeGenerated.function("save", text, "void") { args -> saved.add(args[0] as String); Unit },
            // A write that takes longer than the close. An interrupt ends it early.
            BakeNativeGenerated.asyncFunction("write", text, "void") { args ->
                Thread.sleep(400)
                file.writeText(args[0] as String)
            },
            BakeNativeGenerated.event("onChange", "string") {
                active += 1
                BakeNativeSubscription { active -= 1 }
            },
        )

        override fun releaseResources() { releases += 1 }
    }

    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private lateinit var activity: Activity
    private lateinit var parent: FrameLayout
    private lateinit var store: Store

    @Before fun open() {
        store = Store(File.createTempFile("close-saves", null, instrumentation.targetContext.cacheDir).apply { delete() })
        activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, ImeTestPlainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        main {
            parent = FrameLayout(activity)
            activity.setContentView(parent)
        }
    }

    @After fun close() {
        main { activity.finish() }
        store.file.delete()
    }

    private fun main(work: () -> Unit) = instrumentation.runOnMainSync(work)

    /** `host-runtime.js` sets `__bakeEnd` in an app. Here the page has one cleanup. */
    private fun openRoot(cleanup: String, then: String = ""): BakeNativeRootView {
        lateinit var root: BakeNativeRootView
        main {
            val dp = activity.resources.displayMetrics.density
            root = BakeNativeRootView(activity)
            root.registerModule(store)
            root.registerModule("Screen") { _, _ -> root.destroy(); "closed" }
            val size = FrameLayout.LayoutParams((280 * dp).toInt(), (160 * dp).toInt())
            size.leftMargin = (24 * dp).toInt()
            size.topMargin = (120 * dp).toInt()
            parent.addView(root, size)
            val app = """
                var call = function (method, value) { return __bn.invokeModule("Store", method, [value]); };
                globalThis.__bakeEnd = function () { $cleanup };
                __bn.commit();
                $then
            """.trimIndent()
            root.loadBundle(null, app.toByteArray(), 280f, 160f)
            root.hydrate()
        }
        SystemClock.sleep(300)
        instrumentation.waitForIdleSync()
        return root
    }

    @Test fun aCleanupSavesWhenTheAppClosesTheRoot() {
        val root = openRoot(SAVES)
        main {
            assertEquals(emptyList<String>(), store.saved)
            root.destroy()
            assertEquals("before destroy() returns", listOf("draft", "after two"), store.saved)
            root.destroy()
            assertEquals("once", listOf("draft", "after two"), store.saved)
        }
    }

    @Test fun aCleanupSavesWhenAModuleOfThePageClosesTheRoot() {
        val root = openRoot(SAVES, """setTimeout(function () { __bn.invokeModule("Screen", "close", []); call("save", "still running"); }, 5);""")
        main {
            assertEquals(0L, root.nativeHandle)
            assertEquals(listOf("still running", "draft", "after two"), store.saved)
        }
    }

    @Test fun aSlowWriteInFlightIsFinished() {
        val root = openRoot("""call("write", "whole draft");""")
        main {
            root.destroy()
            assertFalse("the close does not wait for it", store.file.exists())
            assertTrue("released while the write runs", store.releases > 0)
        }
        val deadline = SystemClock.uptimeMillis() + 5000
        while (!store.file.exists() && SystemClock.uptimeMillis() < deadline) SystemClock.sleep(50)
        SystemClock.sleep(100)
        assertEquals("whole draft", store.file.readText())
    }

    @Test fun aSubscriptionThatACleanupStartsDoesNotStay() {
        val root = openRoot("""call("onChange", true); call("save", "asked");""")
        main {
            root.destroy()
            assertEquals(listOf("asked"), store.saved)
            assertEquals(0, store.active)
        }
    }

    private companion object {
        const val SAVES = """
            call("save", "draft");
            Promise.resolve().then(function () { return null; }).then(function () { call("save", "after two"); });
        """
    }
}
