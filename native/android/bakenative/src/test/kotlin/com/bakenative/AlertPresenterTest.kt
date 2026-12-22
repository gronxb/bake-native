package com.bakenative

import android.app.Activity
import android.app.Dialog
import android.os.Looper
import android.view.View
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlertDialog

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlertPresenterTest {
    private fun host(activity: Activity, view: View) = BakeViewHost(
        activity, { _, _, _, _ -> }, {}, { _, _ -> }, { _, _, _, _, _ -> },
    ).apply { rootViewProvider = { view } }

    private fun assertUnavailable(host: BakeViewHost) {
        assertEquals(false, host.invokeModule("BakeDialogs", "canPresentAlert"))
        val result = host.invokeModuleWithReqId(9, "BakeDialogs", "showAlert", listOf("{}"))
        assertEquals(-1, result[0])
        assertTrue(result[1].toString().startsWith("E_UNAVAILABLE"))
    }

    @Test fun dialogHostedRootPresentsAndTeardownClosesOnlyItsAlert() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val dialog = Dialog(activity)
        val root = try {
            BakeNativeRootView.skipNativeInitForTest = true
            BakeNativeRootView(dialog.context)
        } finally {
            BakeNativeRootView.skipNativeInitForTest = false
        }
        val replies = mutableListOf<Long>()
        root.host.onSettlePromise = { id, _, _ -> replies.add(id) }
        dialog.setContentView(root)
        assertUnavailable(root.host)
        dialog.show()
        shadowOf(Looper.getMainLooper()).idle()
        try {
            assertSame(dialog.window!!.decorView, root.rootView)
            assertNotSame(activity.window.peekDecorView(), root.rootView)
            assertNotNull(root.windowToken)
            assertEquals(true, root.host.invokeModule("BakeDialogs", "canPresentAlert"))
            val result = root.host.invokeModuleWithReqId(1, "BakeDialogs", "showAlert", listOf("{}", "nested"))
            assertEquals(2, result[0])
            shadowOf(Looper.getMainLooper()).idle()
            val alert = ShadowAlertDialog.getLatestAlertDialog()
            assertTrue(alert.isShowing)
            assertSame(activity, alert.ownerActivity)
            root.destroy()
            shadowOf(Looper.getMainLooper()).idle()
            assertFalse(alert.isShowing)
            assertTrue(dialog.isShowing)
            assertTrue(replies.isEmpty())
        } finally {
            dialog.dismiss()
        }
        assertUnavailable(root.host)
    }

    @Test fun aViewConstructedWithTheHostContextCannotBorrowAnotherActivityDialog() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        val b = Robolectric.buildActivity(Activity::class.java).setup().get()
        val foreign = Dialog(b)
        val child = View(a)
        foreign.setContentView(child)
        foreign.show()
        shadowOf(Looper.getMainLooper()).idle()
        try {
            assertTrue(child.isAttachedToWindow)
            assertUnavailable(host(a, child))
            assertUnavailable(host(a, foreign.window!!.decorView))
        } finally {
            foreign.dismiss()
        }
    }

    @Test fun finishingDialogOwnerIsRejectedBeforeThePostedTaskCanShow() {
        val activity = Robolectric.buildActivity(Activity::class.java).setup().get()
        val dialog = Dialog(activity)
        dialog.show()
        shadowOf(Looper.getMainLooper()).idle()
        try {
            val host = host(activity, dialog.window!!.decorView)
            val replies = mutableListOf<Pair<Long, Boolean>>()
            host.onSettlePromise = { id, ok, _ -> replies.add(id to ok) }
            assertEquals(2, host.invokeModuleWithReqId(3, "BakeDialogs", "showAlert", listOf("{}"))[0])
            activity.finish()
            assertTrue(activity.isFinishing)
            assertUnavailable(host)
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(listOf(3L to false), replies)
        } finally {
            dialog.dismiss()
        }
    }

    @Test fun frontActivityCannotStealAnotherRootsDialogOrReceiveItsDismissal() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        val left = host(a, a.window.decorView)
        val b = Robolectric.buildActivity(Activity::class.java).setup().get()
        b.window.decorView.requestFocus()
        val right = host(b, b.window.decorView)
        val replies = mutableListOf<Long>()
        left.onSettlePromise = { id, _, _ -> replies.add(id) }
        assertEquals(true, left.invokeModule("BakeDialogs", "canPresentAlert"))
        left.invokeModuleWithReqId(1, "BakeDialogs", "showAlert", listOf("{}", "a"))
        shadowOf(Looper.getMainLooper()).idle()
        val first = ShadowAlertDialog.getLatestAlertDialog()
        assertSame(a, first.ownerActivity)
        right.invokeModuleWithReqId(2, "BakeDialogs", "showAlert", listOf("{}", "b"))
        shadowOf(Looper.getMainLooper()).idle()
        val second = ShadowAlertDialog.getLatestAlertDialog()
        assertSame(b, second.ownerActivity)
        left.alerts.dismiss()
        shadowOf(Looper.getMainLooper()).idle()
        assertFalse(first.isShowing)
        assertTrue(second.isShowing)
        assertTrue(replies.isEmpty())
        assertUnavailable(host(a, b.window.decorView))
        assertUnavailable(host(a, View(a)))
        right.invokeModule("BakeDialogs", "dismissAlert", listOf("b"))
        assertFalse(second.isShowing)
    }

    @Test fun postedTaskRejectsDetachAndIgnoresReset() {
        val a = Robolectric.buildActivity(Activity::class.java).setup().get()
        val root = View(a)
        a.setContentView(root)
        val host = host(a, root)
        val replies = mutableListOf<Pair<Long, Boolean>>()
        host.onSettlePromise = { id, ok, _ -> replies.add(id to ok) }
        assertTrue(host.alerts.available())
        host.invokeModuleWithReqId(3, "BakeDialogs", "showAlert", listOf("{}"))
        host.alerts.dismiss()
        host.invokeModuleWithReqId(4, "BakeDialogs", "showAlert", listOf("{}"))
        a.setContentView(View(a))
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf(4L to false), replies)
        assertEquals(-1, host.invokeModuleWithReqId(5, "BakeDialogs", "showAlert", listOf("{}"))[0])
    }
}
