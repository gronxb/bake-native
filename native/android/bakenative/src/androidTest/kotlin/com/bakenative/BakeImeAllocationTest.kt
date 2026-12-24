package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import android.view.WindowManager.LayoutParams
import android.widget.EditText
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * What following the keyboard costs a layout in which nothing has changed: no memory. On a device, because
 * Robolectric allocates for each call of a View. It needs neither the JNI libraries nor a bundle.
 */
class BakeImeAllocationTest {
    private var sink: Any? = null

    /** Bytes of this thread for [CALLS] calls, after as many to warm up. */
    @Suppress("DEPRECATION")
    private fun bytes(name: String, call: Runnable): Int {
        repeat(CALLS) { call.run() }
        Debug.startAllocCounting()
        try {
            Debug.resetThreadAllocSize()
            repeat(CALLS) { call.run() }
            return Debug.getThreadAllocSize().also { Log.i("ImeAlloc", "api=${Build.VERSION.SDK_INT} $name: $it bytes in $CALLS calls") }
        } finally {
            Debug.stopAllocCounting()
        }
    }

    @Test
    fun aLayoutWithoutAChangeAllocatesNothing() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, DialogAlertActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        lateinit var root: BakeNativeRootView
        lateinit var field: EditText
        try {
            instrumentation.runOnMainSync {
                root = try {
                    BakeNativeRootView.skipNativeInitForTest = true
                    BakeNativeRootView(activity)
                } finally {
                    BakeNativeRootView.skipNativeInitForTest = false
                }
                field = EditText(activity)
                root.pageScrollView.addView(field)
                activity.setContentView(root)
            }
            instrumentation.waitForIdleSync()
            instrumentation.runOnMainSync {
                field.layout(0, 0, 400, 100)
                val control = bytes("control, one IntArray(2)") { sink = IntArray(2) }
                assertTrue("the counter sees an array: $control", control >= 16 * CALLS)

                root.imeBottomInsetPx = 600
                assertEquals(0, bytes("overlap of an open keyboard") { root.computeImeOverlapPx() })
                root.imeBottomInsetPx = 0
                if (Build.VERSION.SDK_INT >= 30) {
                    val watcher = checkNotNull(root.devState.imeInsetWatcher)
                    val planted = bytes("closed, with a planted array") {
                        sink = IntArray(2)
                        watcher.onGlobalLayout()
                    }
                    assertTrue("the counter sees an array in the listener: $planted", planted >= 16 * CALLS)
                    assertEquals(0, bytes("closed", watcher::onGlobalLayout))
                    return@runOnMainSync
                }

                val watcher = root.devState.imeWatcher
                assertNotNull(watcher)
                field.clearFocus()
                assertEquals(0, bytes("closed", watcher!!::onGlobalLayout))
                assertTrue(field.requestFocus())
                // This one asks the system process on each call.
                assertEquals(0, bytes("closed, a field has the focus", watcher::onGlobalLayout))
                val half = root.rootView.height / 2
                root.imeState.below30.visibleBottom = VisibleBottom { half }
                // The first one asks for another layout, the second one is the answer.
                repeat(2) { watcher.onGlobalLayout() }
                assertTrue("open", root.imeBottomInsetPx > 0)
                assertEquals(0, bytes("open", watcher::onGlobalLayout))
            }
        } finally {
            instrumentation.runOnMainSync {
                root.destroy()
                activity.finish()
            }
        }
    }

    /** The same in each mode with the real keyboard. With adjustNothing the extra window is laid out too, and read on its own. */
    @Test
    fun aLayoutAllocatesNothingWithTheKeyboardInEachMode() {
        assumeTrue("from Android 11 on nothing follows the layouts", Build.VERSION.SDK_INT < 30)
        everyCase(ImeTestScreen.MODES.keys.toList()) { mode ->
            val screen = ImeTestScreen(mode)
            try {
                screen.goBehindTheBar()
                var hasExtra = false
                val wrong = ArrayList<String>()
                fun measure(state: String, isOpen: Boolean) = screen.main {
                    val extra = checkNotNull(BakeImeWindow.of(screen.decor))
                    val view = extra.view
                    assertEquals("$state: the extra window", hasExtra, view != null)
                    val watcher = checkNotNull(screen.root.devState.imeWatcher)
                    assertEquals(state, isOpen, screen.root.imeBottomInsetPx > 0)
                    val events = screen.events.size
                    val layouts = mutableListOf("the page's window" to Runnable(watcher::onGlobalLayout))
                    if (view != null) {
                        layouts += "the extra window" to Runnable(extra::onGlobalLayout)
                        layouts += "only the reading" to Runnable { watcher.onLayoutOf(view) }
                    }
                    for ((name, layout) in layouts) {
                        val used = bytes("mode $mode, $state, $name", layout)
                        if (used != 0) wrong += "$state, $name: $used bytes in $CALLS calls"
                    }
                    assertTrue("$state: the extra window is still there", extra.view === view)
                    assertEquals("$state: nothing was told", events, screen.events.size)
                }
                screen.main { screen.hostField.requestFocus() }
                measure("closed, no field of ours has the focus", isOpen = false)
                screen.main { assertTrue(screen.field.requestFocus()) }
                hasExtra = mode == LayoutParams.SOFT_INPUT_ADJUST_NOTHING
                if (hasExtra) screen.waitFor("the extra window is laid out") { BakeImeWindow.of(screen.decor)?.view?.isLaidOut == true }
                SystemClock.sleep(500)
                measure("closed, a field has the focus", isOpen = false)
                screen.openKeyboard(screen.field)
                measure("open", isOpen = true)
                screen.hasWindows("allocation, mode $mode, open", ImeTestScreen.ACTIVITY, screen.extraOfPage)
                // The page is still told about the keyboard under a sheet that came while it was open.
                val inSheet = screen.openInDialog(sheet = true)
                screen.waitForKeyboard(false)
                screen.waitUntilQuiet()
                measure("closed, under a sheet", isOpen = false)
                screen.openKeyboard(inSheet)
                screen.waitUntilQuiet()
                measure("open, under a sheet", isOpen = true)
                assertEquals("", wrong.joinToString("\n"))
            } finally {
                screen.close()
            }
        }
    }

    /** The same on Android 11 and newer, and each drawn frame while the window has moved up for a field at the page's end. */
    @Test
    fun aLayoutAndAFrameAllocateNothingWithTheOpenKeyboard() = everyCase(ImeTestScreen.MODES.keys.toList()) { mode ->
        val screen = ImeTestScreen(mode)
        try {
            screen.main { screen.field.applyFrame(0, screen.root.height - 120, 400, 120) }
            screen.openKeyboard(screen.field)
            screen.waitUntilQuiet()
            screen.main {
                assertTrue("open", screen.root.imeBottomInsetPx > 0)
                val events = screen.events.size
                val watch = screen.root.placeWatch
                val calls = mutableListOf("a frame" to Runnable { watch.onPreDraw() })
                screen.root.devState.imeInsetWatcher?.let { calls += "a layout" to Runnable(it::onGlobalLayout) }
                assertEquals("mode $mode: calls", if (Build.VERSION.SDK_INT >= 30) 2 else 1, calls.size)
                val used = calls.map { (name, call) -> name to bytes("mode $mode, open, $name", call) }
                assertEquals("mode $mode", calls.map { it.first to 0 }, used)
                assertEquals("mode $mode: nothing was told", events, screen.events.size)
            }
        } finally {
            screen.close()
        }
    }

    private companion object {
        const val CALLS = 2000
    }
}
