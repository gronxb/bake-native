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
                if (Build.VERSION.SDK_INT >= 30) return@runOnMainSync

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

    /**
     * The same with adjustNothing, where the extra window is asked, and with the real keyboard. Promised is 0 for a layout of
     * the page's window and for the reading. A layout of the extra window itself is only measured and logged: it comes when the
     * keyboard opens or changes, and once for each size of a dragged split. The follow-up PR "loop over the pages of the
     * keyboard window without an iterator" makes that one 0 too, and asserts it here.
     */
    @Test
    fun aLayoutOfThePageAllocatesNothingWithTheExtraWindow() {
        assumeTrue("from Android 11 on there is no extra window", Build.VERSION.SDK_INT < 30)
        val screen = ImeTestScreen(LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        try {
            screen.main { assertTrue(screen.field.requestFocus()) }
            screen.waitFor("the extra window is laid out") { BakeImeWindow.of(screen.decor)?.view?.isLaidOut == true }
            SystemClock.sleep(500)
            val wrong = ArrayList<String>()
            fun measure(state: String, isOpen: Boolean) = screen.main {
                val extra = checkNotNull(BakeImeWindow.of(screen.decor)) { "$state: no extra window" }
                val view = checkNotNull(extra.view) { "$state: the extra window has gone" }
                val watcher = checkNotNull(screen.root.devState.imeWatcher)
                assertEquals(state, isOpen, screen.root.imeBottomInsetPx > 0)
                val events = screen.events.size
                val layouts = listOf(
                    Triple("the page's window", true, Runnable(watcher::onGlobalLayout)),
                    Triple("the extra window", false, Runnable(extra::onGlobalLayout)),
                    Triple("only the reading", true, Runnable { watcher.onLayoutOf(view) }),
                )
                for ((name, isPromised, layout) in layouts) {
                    val used = bytes("adjustNothing, $state, $name", layout)
                    if (isPromised && used != 0) wrong += "$state, $name: $used bytes in $CALLS calls"
                }
                assertTrue("$state: the extra window is still there", extra.view === view && view.isAttachedToWindow)
                assertEquals("$state: nothing was told", events, screen.events.size)
            }
            measure("closed, a field has the focus", isOpen = false)
            screen.openKeyboard(screen.field)
            measure("open", isOpen = true)
            assertEquals("", wrong.joinToString("\n"))
        } finally {
            screen.close()
        }
    }

    private companion object {
        const val CALLS = 2000
    }
}
