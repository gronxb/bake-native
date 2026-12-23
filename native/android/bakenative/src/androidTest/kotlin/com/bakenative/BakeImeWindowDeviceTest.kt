package com.bakenative

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.widget.EditText
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** The extra window with the real window manager: it opens, takes no focus, and has gone after finish(). */
class BakeImeWindowDeviceTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun waitFor(what: String, condition: () -> Boolean) {
        val end = SystemClock.uptimeMillis() + 5000
        var met = false
        while (!met && SystemClock.uptimeMillis() < end) {
            instrumentation.waitForIdleSync()
            instrumentation.runOnMainSync { met = condition() }
            if (!met) SystemClock.sleep(50)
        }
        assertTrue(what, met)
    }

    @Test
    fun itOpensWithoutTheFocusAndLeavesWithTheActivity() {
        assumeTrue("from Android 11 on there is none", Build.VERSION.SDK_INT < 30)
        val activity: Activity = instrumentation.startActivitySync(
            Intent(instrumentation.targetContext, DialogAlertActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        val decor = activity.window.decorView
        lateinit var root: BakeNativeRootView
        instrumentation.runOnMainSync {
            activity.window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
            root = try {
                BakeNativeRootView.skipNativeInitForTest = true
                BakeNativeRootView(activity)
            } finally {
                BakeNativeRootView.skipNativeInitForTest = false
            }
            val field = EditText(activity)
            root.pageScrollView.addView(field)
            activity.setContentView(root)
            field.requestFocus()
        }
        waitFor("the extra window is laid out") { BakeImeWindow.of(decor)?.view?.isLaidOut == true }
        var extra: View? = null
        instrumentation.runOnMainSync {
            extra = BakeImeWindow.of(decor)?.view
            assertTrue("the host keeps the focus", activity.hasWindowFocus())
            assertFalse(extra!!.hasWindowFocus())
            assertEquals("no keyboard", 0, root.imeBottomInsetPx)
            activity.finish()
        }
        waitFor("the extra window has gone") { !extra!!.isAttachedToWindow && activity.isDestroyed }
        instrumentation.runOnMainSync { assertNull(BakeImeWindow.of(decor)) }
    }
}
