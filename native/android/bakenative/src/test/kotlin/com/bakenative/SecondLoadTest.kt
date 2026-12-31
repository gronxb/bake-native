package com.bakenative

import android.app.Activity
import android.os.Looper
import android.view.View
import android.widget.FrameLayout
import com.bakenative.modules.BakeNativeMember
import com.bakenative.modules.BakeNativeSpecModule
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

/** A root view takes one bundle. A second load must not reach the document of the first. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "xhdpi", shadows = [ShadowNativeRoot::class], instrumentedPackages = ["com.bakenative"])
class SecondLoadTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val container = FrameLayout(RuntimeEnvironment.getApplication())
    private lateinit var root: BakeNativeRootView

    private fun open(laidOut: Boolean = true) {
        NativeCalls.reset()
        ShadowLog.clear()
        BakeNativeRootView.skipNativeInitForTest = true
        root = try {
            BakeNativeRootView(container.context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        root.nativeHandle = 1L
        // A card: smaller than its container, and not at its corner.
        container.addView(root, FrameLayout.LayoutParams(420, 260).apply { leftMargin = 40; topMargin = 120 })
        if (laidOut) layout()
    }

    private fun layout() {
        container.measure(
            View.MeasureSpec.makeMeasureSpec(800, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1400, View.MeasureSpec.EXACTLY),
        )
        container.layout(0, 0, 800, 1400)
    }

    private fun openRunningApp() {
        open()
        root.loadBundle(null, ByteArray(1), 210f, 130f)
        assertTrue("SETUP", root.hermesStarted)
        assertEquals("SETUP", listOf(40, 120, 460, 380), listOf(root.left, root.top, root.right, root.bottom))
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
        "prefetches ${root.metrics.prefetchesStarted}", "box ${root.left} ${root.top} ${root.right} ${root.bottom}",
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

    /** The first screen is in the page and JavaScript waits for the host. Another first screen would stand below it. */
    @Test
    fun aHeldFirstScreenKeepsItsBundle() {
        val wrong = mutableListOf<String>()
        for ((name, load) in ways()) {
            open()
            root.holdHydration = true
            val first = ByteArray(1)
            root.loadBundle(ByteArray(1), first, 210f, 130f)
            assertEquals("SETUP: $name", 1, NativeCalls.log.count { it == "load" })
            val before = state()
            load()
            (state() - before.toSet()).forEach { wrong += "$name: $it" }
            val screens = NativeCalls.log.count { it == "load" }
            if (screens != 1) wrong += "$name: $screens first screens in one page"
            if (root.pendingHbc !== first) wrong += "$name: another bundle would start"
            if (warnings() != 1) wrong += "$name: ${warnings()} warnings"
            root.hydrate()
            val starts = NativeCalls.log.filter { it.startsWith("start") }
            if (starts != listOf("start 210.0 x 130.0")) wrong += "$name: $starts"
        }
        assertEquals("", wrong.joinToString("\n"))
    }

    /** Before the first layout nothing is in the document, so the later bundle is the one that loads. */
    @Test
    fun aLoadThatWaitsForTheFirstLayoutIsReplaced() {
        open(laidOut = false)
        root.loadBundle(null, ByteArray(1), 0f, 0f)
        val second = ByteArray(2)
        root.loadBundle(ByteArray(1), second, 0f, 0f)
        assertSame(second, root.pendingHbc)
        assertEquals(emptyList<String>(), NativeCalls.log.filter { it == "load" || it.startsWith("start") })
        layout()
        assertEquals(1, NativeCalls.log.count { it == "load" })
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

    /** A module of the old app lets go during the reload and tells the host, which loads something else at once. */
    @Test
    fun aLoadInsideTheReloadDoesNotTakeTheRoot() {
        openRunningApp()
        var released = 0
        root.registerModule(object : BakeNativeSpecModule("Device") {
            override fun members(): List<BakeNativeMember> = emptyList()
            override fun releaseResources() {
                if (released++ == 0) root.loadBundle(null, ByteArray(3), 100f, 50f)
            }
        })
        root.resetForReload(root.nativeHandle)
        assertEquals("SETUP", 1, released)
        NativeCalls.take()
        root.loadBundle(null, ByteArray(2), 210f, 130f)
        assertEquals(listOf("start 210.0 x 130.0"), NativeCalls.log.filter { it.startsWith("start") })
        assertTrue(root.hermesStarted)
        assertEquals("the load of the host", 1, warnings())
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
        const val WARNING = "This root view already has a bundle. Create a new root view to load another one."
    }
}
