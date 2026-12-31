package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.os.Build
import android.view.View
import android.view.inspector.WindowInspector
import android.widget.TextView
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test

class DialogAlertActivity : Activity()

class DialogHostedAlertTest {
    /** WindowInspector came with Android 10. Before that the same list is a private field, which Android 9 lets an app read. */
    private fun windowViews(): List<View> {
        if (Build.VERSION.SDK_INT >= 29) return WindowInspector.getGlobalWindowViews()
        val global = Class.forName("android.view.WindowManagerGlobal")
        val views = global.getDeclaredField("mViews").apply { isAccessible = true }
        return (views.get(global.getMethod("getInstance").invoke(null)) as List<*>).map { it as View }
    }

    @Test fun alertOpensAboveTheHostDialogAndClosesWithItsRoot() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val intent = Intent(instrumentation.targetContext, DialogAlertActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity = instrumentation.startActivitySync(intent)
        lateinit var dialog: Dialog
        lateinit var root: BakeNativeRootView
        val replies = mutableListOf<Long>()
        val message = "Alert inside the embedded dialog"
        try {
            instrumentation.runOnMainSync {
                dialog = Dialog(activity)
                // Exercise the actual window and host module without requiring a JS bundle or JNI libraries.
                root = try {
                    BakeNativeRootView.skipNativeInitForTest = true
                    BakeNativeRootView(dialog.context)
                } finally {
                    BakeNativeRootView.skipNativeInitForTest = false
                }
                root.host.onSettlePromise = { id, _, _ -> replies.add(id) }
                dialog.setContentView(root)
                dialog.show()
            }
            instrumentation.waitForIdleSync()
            instrumentation.runOnMainSync {
                assertSame(dialog.window!!.decorView, root.rootView)
                assertNotSame(activity.window.peekDecorView(), root.rootView)
                assertTrue(root.isAttachedToWindow)
                assertNotNull(root.windowToken)
                assertEquals(true, root.host.invokeModule("BakeDialogs", "canPresentAlert"))
                val args = listOf("""{"message":"$message"}""", "nested")
                assertEquals(2, root.host.invokeModuleWithReqId(1, "BakeDialogs", "showAlert", args)[0])
            }
            instrumentation.waitForIdleSync()
            lateinit var alert: View
            instrumentation.runOnMainSync {
                alert = windowViews().single {
                    it.findViewById<TextView>(android.R.id.message)?.text?.toString() == message
                }
                assertNotSame(dialog.window!!.decorView, alert)
                assertTrue(alert.isShown)
                root.destroy()
            }
            instrumentation.waitForIdleSync()
            instrumentation.runOnMainSync {
                assertFalse(alert.isAttachedToWindow)
                assertTrue(dialog.isShowing)
                assertTrue(replies.isEmpty())
            }
        } finally {
            instrumentation.runOnMainSync {
                dialog.dismiss()
                activity.finish()
            }
        }
    }
}
