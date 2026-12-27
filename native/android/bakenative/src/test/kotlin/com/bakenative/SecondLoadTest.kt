package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLog
import java.io.File
import java.time.Duration

/** A root runs one bundle in its life. A second load after the app has started must not reach the app's document. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "xhdpi", shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
class SecondLoadTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val container = FrameLayout(RuntimeEnvironment.getApplication())
    private lateinit var root: BakeNativeRootView

    private fun open() {
        NativeCalls.reset()
        ShadowLog.clear()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(container.context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        container.addView(root, FrameLayout.LayoutParams(420, 260))
        layout()
    }

    private fun layout() {
        container.measure(
            View.MeasureSpec.makeMeasureSpec(420, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(260, View.MeasureSpec.EXACTLY),
        )
        container.layout(0, 0, 420, 260)
    }

    private fun openRunningApp() {
        open()
        root.loadBundle(null, ByteArray(1), 210f, 130f)
        assertTrue("SETUP", root.hermesStarted)
        assertFalse("SETUP", root.host.waitsForJs)
        NativeCalls.take()
        NativeCalls.language.clear()
    }

    /** Every public way to load, with another app. */
    private fun ways(): Map<String, () -> Unit> {
        val dir = folder.newFolder()
        File(dir, "app.hbc").writeBytes(ByteArray(2))
        File(dir, "frame.baked").writeBytes(ByteArray(1))
        File(dir, "app.css").writeText(".box { width: 10px }")
        File(dir, "manifest.json").writeText("{}")
        return mapOf(
            "folder" to { root.loadBundle(dir, 100f, 50f) },
            "folder and screen" to { root.loadBundle(dir, 100f, 50f, "/b", mapOf("a" to "b")) },
            "folder without a size" to { root.loadBundle(dir, 0f, 0f) },
            "assets" to { root.loadBundleFromAssets("other", 100f, 50f) },
            "assets and screen" to { root.loadBundleFromAssets("other", 100f, 50f, "/b", mapOf("a" to "b")) },
            "bytes" to { root.loadBundle(ByteArray(1), ByteArray(2), 100f, 50f) },
            "bytes without a first screen" to { root.loadBundle(null, ByteArray(2), 100f, 50f) },
        )
    }

    /** What a load can change on the root and on the native side. */
    private fun state() = listOf(
        "calls ${NativeCalls.log}", "language ${NativeCalls.language}", "viewport ${root.viewportDpForTest}",
        "waits ${root.host.waitsForJs}", "bundle ${root.pendingHbc?.size}", "folder ${root.bundleDir}",
        "assets ${root.bundleAssetPrefix}", "screen ${root.devState.bundleScreen}", "group ${root.devState.screenGroupStorageKey}",
        "prefetches ${root.metrics.prefetchesStarted}",
    )

    private fun warnings() = ShadowLog.getLogsForTag("BakeNative").count { it.msg == WARNING }

    @After
    fun tearDown() {
        if (!::root.isInitialized) return
        root.nativeHandle = 0L
        root.destroy()
        NativeCalls.reset()
    }

    @Test
    fun aSecondLoadLeavesTheRunningAppAlone() {
        val wrong = mutableListOf<String>()
        for ((name, load) in ways()) {
            openRunningApp()
            NativeCalls.prefetchesUser = true
            root.initialProps = mapOf("user" to "ada")
            val before = state()
            load()
            // Also a third call.
            load()
            (state() - before.toSet()).forEach { wrong += "$name: $it" }
            if (warnings() != 1) wrong += "$name: ${warnings()} warnings"
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** The first screen shows, and JavaScript starts with the next frame. That is too late for another bundle. */
    @Test
    fun aStartThatWaitsForTheNextFrameCounts() {
        Robolectric.buildActivity(Activity::class.java).setup().get().setContentView(container)
        val wrong = mutableListOf<String>()
        for ((name, load) in ways()) {
            open()
            val first = ByteArray(1)
            root.loadBundle(ByteArray(1), first, 210f, 130f)
            assertFalse("SETUP: $name", root.hermesStarted)
            NativeCalls.take()
            val before = state()
            load()
            (state() - before.toSet()).forEach { wrong += "$name: $it" }
            if (root.pendingHbc !== first) wrong += "$name: another bundle would start"
            if (warnings() != 1) wrong += "$name: ${warnings()} warnings"
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100))
            val starts = NativeCalls.log.filter { it.startsWith("start") }
            if (starts != listOf("start 210.0 x 130.0")) wrong += "$name: $starts"
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** A held first screen waits for the host, so the bundle that starts can still be another one. */
    @Test
    fun aLoadBeforeTheStartReplacesTheBundle() {
        open()
        root.holdHydration = true
        root.loadBundle(ByteArray(1), ByteArray(1), 210f, 130f)
        val second = ByteArray(2)
        root.loadBundle(ByteArray(1), second, 210f, 130f)
        assertSame(second, root.pendingHbc)
        root.hydrate()
        assertTrue(root.hermesStarted)
        assertEquals(0, warnings())
    }

    @Test
    fun anotherRootLoadsAsBefore() {
        openRunningApp()
        val running = root
        running.loadBundle(null, ByteArray(2), 210f, 130f)
        open()
        root.loadBundle(null, ByteArray(2), 210f, 130f)
        assertTrue(root.hermesStarted)
        assertEquals(0, warnings())
        running.nativeHandle = 0L
        running.destroy()
    }

    /** What the dev server does with a new build: it empties the root first. */
    @Test
    fun aReloadOfTheDevServerStartsTheNewBundle() {
        openRunningApp()
        root.resetForReload(root.nativeHandle)
        NativeCalls.take()
        root.loadBundle(null, ByteArray(2), 210f, 130f)
        assertEquals(1, NativeCalls.log.count { it.startsWith("start") })
        assertEquals(0, warnings())
    }

    /** The same while a start waits for its frame: the reload takes that start away. */
    @Test
    fun aReloadBeforeTheStartLoadsTheNewBundle() {
        open()
        root.loadBundle(ByteArray(1), ByteArray(1), 210f, 130f)
        root.resetForReload(root.nativeHandle)
        root.loadBundle(null, ByteArray(2), 210f, 130f)
        assertTrue(root.hermesStarted)
        assertEquals(0, warnings())
    }

    @Test
    fun aLoadAfterDestroyDoesNothingAndSaysNothing() {
        openRunningApp()
        root.destroy()
        root.nativeHandle = 0L
        NativeCalls.take()
        root.loadBundle(null, ByteArray(2), 210f, 130f)
        assertEquals(emptyList<String>(), NativeCalls.take())
        assertEquals(0, warnings())
    }

    private companion object {
        const val WARNING = "This root view already runs a bundle. Create a new root view to load another one."
    }
}
